import { PublicToolList } from "@/components/PublicToolList";
import { SignInCta } from "@/components/SignInCta";

export default function Home() {
  return (
    <div className="space-y-8">
      <section className="space-y-3 text-center">
        <h1 className="text-4xl font-bold tracking-tight">LendLoop</h1>
        <p className="text-lg text-stone-600">Borrow what you need. Lend what you don&apos;t.</p>
        <SignInCta />
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Available in the neighborhood</h2>
        <PublicToolList />
      </section>
    </div>
  );
}
