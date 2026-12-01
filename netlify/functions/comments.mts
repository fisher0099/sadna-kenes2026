import { getStore } from "@netlify/blobs"
import type { Config, Context } from "@netlify/functions"

// Each comment is its own blob (key "c/<time>-<random>"), so two people posting
// at once never overwrite each other.
type Comment = { id: string; name: string; text: string; createdAt: string }

const MAX_NAME = 60
const MAX_TEXT = 2000
const store = () => getStore({ name: "comments", consistency: "strong" })

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } })

async function listComments(): Promise<Comment[]> {
  const s = store()
  const { blobs } = await s.list({ prefix: "c/" })
  const items = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))
  return (items.filter(Boolean) as Comment[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function isAdmin(req: Request): boolean {
  const key = Netlify.env.get("ADMIN_KEY")
  return Boolean(key) && req.headers.get("x-admin-key") === key
}

export default async (req: Request, context: Context) => {
  if (req.method === "GET") {
    return json({ comments: await listComments() })
  }

  if (req.method === "POST") {
    let body: Record<string, unknown>
    try {
      body = await req.json()
    } catch {
      return json({ error: "בקשה לא תקינה" }, 400)
    }
    // Honeypot: real visitors never see or fill this field.
    if (typeof body.website === "string" && body.website.trim() !== "") {
      return json({ ok: true })
    }
    const name = String(body.name ?? "").trim().slice(0, MAX_NAME) || "אנונימי/ת"
    const text = String(body.text ?? "").trim()
    if (text.length < 2) return json({ error: "התגובה ריקה" }, 400)
    if (text.length > MAX_TEXT) return json({ error: `התגובה ארוכה מדי (עד ${MAX_TEXT} תווים)` }, 400)

    const createdAt = new Date().toISOString()
    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
    const comment: Comment = { id, name, text, createdAt }
    await store().setJSON(`c/${id}`, comment, { onlyIfNew: true })
    return json({ comment }, 201)
  }

  if (req.method === "DELETE") {
    if (!isAdmin(req)) return json({ error: "אין הרשאה" }, 401)
    const id = new URL(req.url).searchParams.get("id") ?? ""
    if (!/^[\w-]+$/.test(id)) return json({ error: "מזהה לא תקין" }, 400)
    await store().delete(`c/${id}`)
    return json({ ok: true })
  }

  return json({ error: "Method not allowed" }, 405)
}

export const config: Config = {
  path: "/api/comments",
  method: ["GET", "POST", "DELETE"],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
