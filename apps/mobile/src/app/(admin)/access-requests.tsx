import { Redirect } from "expo-router";

// Access requests moved into People → Requests (Dec 2026). Kept so old links
// and bookmarks still open the right place.
export default function AccessRequestsRedirect() {
  return <Redirect href={"/(admin)/(tabs)/people/requests" as any} />;
}
