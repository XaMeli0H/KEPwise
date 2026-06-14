import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";

export default async function HomePage() {
  const session = await getSessionContext();
  redirect(session ? "/fleet" : "/login");
}
