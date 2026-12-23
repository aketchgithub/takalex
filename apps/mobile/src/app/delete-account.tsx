// Public: how to ask for a Takalex account to be deleted (lib/legal.ts).
// Linked from Account and the landing page, and given to Google Play as the
// account deletion URL: https://takalex-admin.netlify.app/delete-account
import { LegalPage } from "@/components/LegalPage";
import { DELETE_SECTIONS, LEGAL_UPDATED, deletionMailto } from "@/lib/legal";

export default function DeleteAccountRoute() {
  return (
    <LegalPage
      action={{ label: "Email a deletion request", url: deletionMailto() }}
      footer={`Takalex by Chemolex · Last updated ${LEGAL_UPDATED}`}
      related={{ label: "Read the privacy policy ›", route: "/privacy" }}
      intro="You can ask Chemolex to delete your Takalex account and the personal information that goes with it."
      sections={DELETE_SECTIONS}
      title="Delete your Takalex account"
    />
  );
}
