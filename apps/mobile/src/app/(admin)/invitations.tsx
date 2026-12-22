import { Redirect } from "expo-router";

// Invitations moved into People → Invitations (Dec 2026). Kept so old links
// and bookmarks still open the right place.
export default function InvitationsRedirect() {
  return <Redirect href={"/(admin)/(tabs)/people/invitations" as any} />;
}
