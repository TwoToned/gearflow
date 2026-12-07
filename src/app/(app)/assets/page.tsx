import { redirect } from "next/navigation";

/** `/assets` is the Assets module's root, not a page: it lands on the registry (the nav row's own url). */
export default function AssetsRedirect() {
  redirect("/assets/registry");
}
