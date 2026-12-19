// Match the local receipt owner for ACK even after the server linked a guest.
// Only the receipt ID and account mapping are indexed, never URLs or credentials.
interface Receipt {
  account_id?: string | null;
  idempotency_key: string;
}
interface Store {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
function keyFor(server: string, item: Receipt) {
  return 'share.link.v1:' + JSON.stringify([server, item.account_id, item.idempotency_key]);
}
export async function rememberLinkedReceipts(
  store: Store, server: string, items: readonly Receipt[], guest: string, member: string,
) {
  if (!guest || !member || guest === member || !server) return;
  for (const item of items) {
    if (item.account_id !== guest || !item.idempotency_key) continue;
    await store.setItem(keyFor(server, item), member);
  }
}
export async function linkedReceipts<T extends Receipt>(
  store: Store, server: string, others: readonly T[], member: string,
): Promise<T[]> {
  const result: T[] = [];
  if (!server || !member) return result;
  for (const item of others) {
    if (!item.account_id || item.account_id === member || !item.idempotency_key) continue;
    try {
      if (await store.getItem(keyFor(server, item)) === member) result.push(item);
    } catch {
      // A storage error must not grant another account access.
    }
  }
  return result;
}
export async function forgetLinkedReceipt(store: Store, server: string, item: Receipt) {
  await store.removeItem(keyFor(server, item));
}
