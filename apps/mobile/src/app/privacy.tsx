// Public: the privacy policy (lib/legal.ts). Linked from Account and the
// landing page, and given to Google Play as the privacy policy URL:
// https://takalex-admin.netlify.app/privacy
import { LegalPage } from "@/components/LegalPage";
import { LEGAL_UPDATED, PRIVACY_SECTIONS } from "@/lib/legal";

export default function PrivacyRoute() {
  return (
    <LegalPage
      footer={`Takalex by Chemolex · Last updated ${LEGAL_UPDATED}`}
      intro="What Takalex collects, why, and the choices you have."
      related={{ label: "How to delete your account ›", route: "/delete-account" }}
      sections={PRIVACY_SECTIONS}
      title="Privacy policy"
    />
  );
}
