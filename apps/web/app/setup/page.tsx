import { redirect } from "next/navigation";

// Setup now lives at the top of Settings, next to what fixes it.
export default function SetupPage() {
  redirect("/settings#setup");
}
