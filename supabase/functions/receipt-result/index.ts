// 근무짜 · 영수증 서버 읽기 결과 받기
// Claude 예약 작업이 읽은 결과를 작업마다 한 번만 쓴 비밀 토큰과 함께 보내면 저장하고, 올린 사진은 지웁니다.
// 배포할 때 "Verify JWT"(JWT 확인)를 꺼야 합니다. 대신 작업별 토큰으로 확인합니다.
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

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const sha256 = async (t: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const raw = await req.text();
  if (raw.length > 2_000_000) return json({ error: "too large" }, 413);
  let body: { job_id?: string; token?: string; status?: string; result?: unknown; error?: string };
  try { body = JSON.parse(raw); } catch (_) { return json({ error: "bad json" }, 400); }
  const { job_id, token, status } = body;
  if (!job_id || !token || (status !== "done" && status !== "failed")) return json({ error: "bad request" }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });
  const { data: job } = await admin.from("receipt_jobs").select("id,token_hash,status,photos").eq("id", job_id).maybeSingle();
  if (!job || !job.token_hash || job.token_hash !== await sha256(token)) return json({ error: "unknown job or token" }, 403);

  const { error } = await admin.from("receipt_jobs").update({
    status,
    result: status === "done" ? body.result ?? null : null,
    error: status === "failed" ? String(body.error || "읽지 못했어요").slice(0, 300) : null,
    finished_at: new Date().toISOString(),
    token_hash: null,
  }).eq("id", job_id);
  if (error) return json({ error: "save failed" }, 500);

  const paths = ((job.photos || []) as string[][]).flat();
  if (paths.length) await admin.storage.from("receipts").remove(paths);
  return json({ ok: true });
});
