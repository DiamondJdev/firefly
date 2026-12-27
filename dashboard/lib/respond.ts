/** Runs a handler. Failures go to the server log, and the browser gets only `message`. */
export const respond = async (message: string, handler: () => Promise<Response>): Promise<Response> => {
  try {
    const response = await handler();
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error(message, error);
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
};
