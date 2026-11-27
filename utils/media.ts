// Shared image handling for Discord and Telegram posts.
//
// Why upload files instead of linking URLs:
// - Discord embeds that point at external URLs break later if the host moves,
//   expires or rate-limits the file; Discord's own attachment links are signed
//   and expire after ~24h, so they can't be reused as static links either.
// - A file uploaded *with* a message stays valid for as long as the message
//   exists, on both Discord and Telegram.
// So every post downloads its image first, and only posts once it has real
// image bytes in hand.

export interface ImageFile {
  bytes: Uint8Array;
  contentType: string;
  filename: string;
  sourceUrl: string;
}

// Discord webhooks and Telegram sendPhoto both reject files around 10 MB
const MAX_IMAGE_BYTES = 9.5 * 1024 * 1024;

// Logo for embed footers. Served from this app's own /public folder.
const LOGO_URL =
  process.env.LOGO_URL ?? "https://sagamonkes-sales-bot.vercel.app/logo.png";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Download a URL and confirm it really is an image. Returns null if not
// (not found yet, wrong content type, empty, too large, timed out...).
export async function downloadImage(
  url: string,
  baseName = "image",
  timeoutMs = 10_000
): Promise<ImageFile | null> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!contentType.startsWith("image/")) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
    const ext =
      contentType.split("/")[1]?.replace("jpeg", "jpg").replace(/\W.*$/, "") ||
      "png";
    return { bytes, contentType, filename: `${baseName}.${ext}`, sourceUrl: url };
  } catch {
    return null;
  }
}

// Try each candidate URL in order, repeating the whole list a few times.
// `deadline` (epoch ms) stops all trying once reached, so callers on a time
// budget never get stuck behind slow image hosts.
export async function downloadFirstImage(
  urls: Array<string | null | undefined>,
  { attempts = 3, delayMs = 1_500, deadline = Infinity } = {}
): Promise<ImageFile | null> {
  const candidates = Array.from(
    new Set(urls.filter((u): u is string => !!u && u.startsWith("http")))
  );
  if (candidates.length === 0) return null;

  for (let i = 0; i < attempts; i++) {
    for (const url of candidates) {
      const remaining = deadline - Date.now();
      if (remaining < 1_000) return null;
      const image = await downloadImage(url, "image", Math.min(10_000, remaining));
      if (image) return image;
    }
    if (i < attempts - 1) {
      if (deadline - Date.now() < delayMs + 1_000) return null;
      await delay(delayMs);
    }
  }
  console.warn("Could not download any image from:", candidates);
  return null;
}

let logoCache: ImageFile | null = null;

export async function getLogo(): Promise<ImageFile | null> {
  if (logoCache) return logoCache;
  logoCache = await downloadImage(LOGO_URL, "logo");
  if (!logoCache) console.warn("Footer logo could not be downloaded:", LOGO_URL);
  return logoCache;
}

function toBlob(image: ImageFile): Blob {
  return new Blob([image.bytes], { type: image.contentType });
}

// Post a Discord webhook message with the main image (and footer logo)
// uploaded as attachments. The first embed's image and footer icon are
// pointed at those attachments.
export async function postDiscordWithImage(
  webhookUrl: string,
  payload: any,
  image: ImageFile
) {
  const logo = await getLogo();
  const embed = payload.embeds?.[0];

  if (embed) {
    embed.image = { url: `attachment://${image.filename}` };
    if (embed.footer) {
      if (logo) embed.footer.icon_url = `attachment://${logo.filename}`;
      else delete embed.footer.icon_url;
    }
  }

  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  form.append("files[0]", toBlob(image), image.filename);
  if (logo && embed?.footer) form.append("files[1]", toBlob(logo), logo.filename);

  const res = await fetch(webhookUrl, { method: "POST", body: form });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Discord webhook error: ${res.status} — ${body}`);
  }
}

// Post a photo to Telegram by uploading the file itself
export async function sendTelegramPhoto(
  token: string,
  chatId: string,
  image: ImageFile,
  caption: string
) {
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("caption", caption);
  form.append("parse_mode", "HTML");
  form.append("photo", toBlob(image), image.filename);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram sendPhoto error: ${res.status} — ${body}`);
  }
}
