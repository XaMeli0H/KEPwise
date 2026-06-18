import { signIn } from "@/lib/actions/auth";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center bg-background px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-foreground">KEPwise</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Smarte Logistik. Bessere Kontrolle.
        </p>

        {params.error && (
          <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {params.error}
          </p>
        )}

        <form action={signIn} className="mt-6 space-y-4">
          <input type="hidden" name="next" value={params.next ?? "/fleet"} />
          <div>
            <Label htmlFor="email">E-Mail</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div>
            <Label htmlFor="password">Passwort</Label>
            <Input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </div>
          <Button type="submit" className="w-full">
            Anmelden
          </Button>
        </form>
      </div>
    </div>
  );
}
