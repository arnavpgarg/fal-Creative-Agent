import { uploadFileToFal } from "@/lib/agent/fal";

// FAL_KEY is read server-only; the browser sends a base64 data URL and gets
// back a URL the agent can reference. In mock mode (or without a key) the
// image is echoed back unchanged, which the mock agent ignores.
export async function POST(request: Request) {
  const { dataUrl } = (await request.json()) as { dataUrl?: string };
  if (!dataUrl || !/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) {
    return Response.json(
      { error: "Unsupported image. Use JPG, PNG, or WebP." },
      { status: 400 },
    );
  }
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const size = Math.ceil(base64.length * 0.75);
  if (size > 5 * 1024 * 1024) {
    return Response.json(
      { error: "Image is too large. Keep it under 5 MB." },
      { status: 400 },
    );
  }

  const useMock =
    process.env.USE_MOCK === "true" || process.env.USE_MOCK === "1";
  if (useMock || !process.env.FAL_KEY) {
    return Response.json({ url: dataUrl });
  }

  try {
    const blob = new Blob([Buffer.from(base64, "base64")], {
      type: dataUrl.slice(5, dataUrl.indexOf(";")),
    });
    const url = await uploadFileToFal(blob);
    return Response.json({ url });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: `Couldn't upload the image to fal: ${msg}` },
      { status: 500 },
    );
  }
}
