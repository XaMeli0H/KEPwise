// Заглушка `next/headers` для `npm run qa:demo`: движок напоминаний и сессия читают
// cookies() запроса, а вне Next запроса нет. Хранилище — Map в globalThis, куда скрипт
// кладёт cookie сессии посетителя (вход настоящим signInWithPassword).
const jar = (globalThis.__qaCookies ??= new Map());

function cookieStore() {
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    has: (name) => jar.has(name),
    // Пустое значение — так @supabase/ssr удаляет лишние куски cookie сессии.
    set: (name, value) => {
      const [k, v] = typeof name === "object" ? [name.name, name.value] : [name, value];
      if (v) jar.set(k, v);
      else jar.delete(k);
    },
    delete: (name) => jar.delete(name),
  };
}

module.exports = {
  cookies: async () => cookieStore(),
  headers: async () => new Headers({ "accept-language": "de" }),
  draftMode: async () => ({ isEnabled: false }),
};
