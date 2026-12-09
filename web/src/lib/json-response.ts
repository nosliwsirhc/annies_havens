// A JSON answer from one of the Worker's routes (api/*.ts).
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
