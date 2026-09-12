// Путь объекта в Storage, который прислал клиент или лежит в строке, перед
// удалением сервисным ключом сверяем с «своей папкой»: сервисный ключ границ
// организаций не знает, и строка, ссылающаяся на чужой объект, стирала бы его
// вместе с собой. Один сегмент после префикса — без вложенных папок и «..».

/** `true`, если path = `<prefix><имя>` и имя — ровно один сегмент. */
export function isOwnedObjectPath(path: string, prefix: string): boolean {
  if (!prefix.endsWith("/") || !path.startsWith(prefix)) return false;
  const name = path.slice(prefix.length);
  return name.length > 0 && !name.includes("/") && name !== "." && name !== "..";
}
