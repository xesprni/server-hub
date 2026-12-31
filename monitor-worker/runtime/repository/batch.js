export const chunk = async (store, keys) => {
  for (let n = 0; n < keys.length; n += 100)
    await store.delete(keys.slice(n, n + 100));
};
