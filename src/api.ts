/** A request the server answered with an error, with its message for the player. */
export class Failure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
/** Calls this table's server: a GET, or a POST when there is data to send. */
export async function request<T>(route: string, data?: unknown): Promise<T> {
  const response = await fetch(
    `/api/${route}`,
    data
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
      : {},
  );
  const json = await response.json();
  if (!response.ok) throw new Failure(json.message ?? "The game could not be loaded.", response.status);
  return json;
}
