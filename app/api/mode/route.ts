// Reports whether the agent is in mock mode, using the same rule as runAgent:
// mock when USE_MOCK is "true"/"1", or when FAL_KEY is missing.
export function GET() {
  const useMock = process.env.USE_MOCK === "true" || process.env.USE_MOCK === "1";
  const mock = useMock || !process.env.FAL_KEY;
  return Response.json({ mock });
}
