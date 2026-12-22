// 근무짜 · 영수증 서버 읽기 요청
// 로그인한(허락된) 사용자가 올린 사진으로 작업을 만들고, 관리자의 Claude 예약 작업(API 트리거)을 시작합니다.
// 필요한 비밀값(Edge Functions > Secrets): ROUTINE_FIRE_URL, ROUTINE_FIRE_TOKEN
import { createClient } from "npm:@supabase/supabase-js@2";

// 서버 전용 키: 새 키 방식(SUPABASE_SECRET_KEYS)이 있으면 그것, 없으면 예전 service_role 키
function serviceKey(): string {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const v = k.default || Object.values(k)[0];
    if (typeof v === "string" && v) return v;
  } catch (_) { /* 없으면 아래로 */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const sha256 = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST만 받아요" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, serviceKey(), { auth: { persistSession: false } });
  const fireUrl = Deno.env.get("ROUTINE_FIRE_URL"), fireTok = Deno.env.get("ROUTINE_FIRE_TOKEN");
  if (!fireUrl || !fireTok) return json({ error: "서버 설정이 아직 끝나지 않았어요 (관리자 문의)" }, 500);

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: ud } = await admin.auth.getUser(jwt);
  const user = ud?.user;
  if (!user) return json({ error: "로그인이 필요해요" }, 401);

  const { data: reader, error: re } = await admin.from("receipt_readers").select("daily_limit").eq("user_id", user.id).maybeSingle();
  if (re) return json({ error: `허락 목록을 읽지 못했어요 (${re.message})` }, 500);
  if (!reader) return json({ error: "서버 읽기를 쓸 수 있게 허락된 계정이 아니에요. 관리자에게 문의하세요." }, 403);
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await admin.from("receipt_jobs").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).gte("created_at", since);
  const limit = reader.daily_limit ?? 4;
  if ((count ?? 0) >= limit) return json({ error: `24시간에 ${limit}번까지 보낼 수 있어요` }, 429);

  const body = await req.json().catch(() => null);
  const id: string = body?.job_id || "";
  const photos: string[][] = body?.photos;
  const kind = body?.kind === "t1" ? "t1" : "brand"; // brand=매출조회 영수증, t1=T1 심야 점검표
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) || !Array.isArray(photos) ||
      !photos.length || photos.length > 20 || !photos.every((a) => Array.isArray(a) && a.length >= 1 && a.length <= 4)) {
    return json({ error: "요청 형식이 맞지 않아요" }, 400);
  }
  const flat = photos.flat();
  const pre = `${user.id}/${id}/`;
  if (!flat.every((p) => typeof p === "string" && p.startsWith(pre) && /^[0-9]{1,2}-[0-3]\.jpg$/.test(p.slice(pre.length)))) {
    return json({ error: "사진 경로가 맞지 않아요" }, 400);
  }
  const { data: signed, error: se } = await admin.storage.from("receipts").createSignedUrls(flat, 3 * 3600);
  if (se || !signed || signed.some((s) => !s.signedUrl)) return json({ error: "올린 사진을 찾지 못했어요" }, 400);
  const byPath = new Map(signed.map((s) => [s.path, s.signedUrl]));

  const token = crypto.randomUUID() + crypto.randomUUID();
  const { error: ie } = await admin.from("receipt_jobs").insert({
    id, user_id: user.id, kind, photo_count: photos.length, photos, token_hash: await sha256(token),
  });
  if (ie) return json({ error: "작업을 만들지 못했어요" }, 500);

  const text = JSON.stringify({
    job_id: id,
    kind,
    result_url: `${url}/functions/v1/receipt-result`,
    token,
    photos: photos.map((a) => a.map((p) => byPath.get(p))),
  });
  let fr: Response;
  try {
    fr = await fetch(fireUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fireTok}`,
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });
  } catch (_) {
    await admin.from("receipt_jobs").update({ status: "failed", error: "읽기 작업을 시작하지 못했어요", token_hash: null }).eq("id", id);
    return json({ error: "읽기 작업을 시작하지 못했어요" }, 502);
  }
  const fj = await fr.json().catch(() => ({}));
  if (!fr.ok) {
    const msg = fr.status === 429 ? "지금 요청이 많아요. 잠시 뒤 다시 보내 주세요" : `읽기 작업을 시작하지 못했어요 (${fr.status})`;
    await admin.from("receipt_jobs").update({ status: "failed", error: msg, token_hash: null }).eq("id", id);
    return json({ error: msg }, 502);
  }
  await admin.from("receipt_jobs").update({ status: "reading", session_url: fj?.claude_code_session_url ?? null }).eq("id", id);
  return json({ ok: true, job_id: id });
});
