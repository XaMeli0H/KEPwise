// Экран ожидания для загрузки раздела (loading.tsx каждой вкладки): логотип
// по центру экрана переливается, пока страница едет с сервера. Решение 13.09:
// вместо серых плашек — один знак по центру, как на входе.
import { KepwiseLogo } from "@/components/brand/kepwise-logo";

export function PageSkeleton() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" aria-hidden="true" data-kw-loading="page">
      <KepwiseLogo size={28} animate="loop" />
    </div>
  );
}
