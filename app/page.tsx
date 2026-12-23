import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

// The front door: send each person to their own dashboard, or to sign in.
export default async function Home() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  redirect(viewer.role === "super_admin" ? "/admin" : "/app");
}
