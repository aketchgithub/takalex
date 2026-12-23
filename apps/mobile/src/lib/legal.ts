// The privacy policy and the account deletion page (Google Play's User Data
// policy: every app that lets people create an account needs a privacy
// policy and a way to request account deletion, in the app and on the web).
// Both are public pages: /privacy and /delete-account, on the phone and on
// the website. Plain text here, laid out by components/LegalPage.tsx.
// Chemolex reviewed the contact address (Owino, 23 Dec 2026). Change
// LEGAL_UPDATED whenever the wording changes.

export const CONTACT_EMAIL = "takalex@chemolex.co.ke";
export const LEGAL_UPDATED = "23 December 2026";
export const DELETE_EMAIL_SUBJECT = "Delete my Takalex account";

// A paragraph is a string; a list is an array of strings.
export type LegalBlock = string | string[];
export type LegalSection = { heading: string; blocks: LegalBlock[] };

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: "Who we are",
    blocks: [
      "Takalex is an app run by Chemolex for recording plastic collected by waste picker groups in Kenya. This policy explains what information Takalex collects, why, who can see it and the choices you have.",
      `Questions about your information: ${CONTACT_EMAIL}.`,
    ],
  },
  {
    heading: "What we collect",
    blocks: [
      [
        "Account details: your full name, phone number, email address, your role (collector, site manager, recycler or administrator) and the group or site you belong to.",
        "Access requests: the name, phone number or email, role and group you give when you ask to join.",
        "Deliveries: the material, the weight you report and the weight checked at the site, the date and time, the photos you take (the whole load, and if you add them, the scale reading and a close-up), review notes and who reviewed the delivery.",
        "Location: your phone's location at the moment you record a delivery, only if you allow location access. You can record deliveries without it.",
        "Error reports: when the app crashes or something fails, technical details such as the app version, the type of phone and the error, so we can fix it.",
      ],
      "Some things stay only on your phone: your text size and light or dark setting, and deliveries waiting to upload until they are sent.",
    ],
  },
  {
    heading: "Why we use it",
    blocks: [
      [
        "To let you sign in, and to reset your password if you forget it.",
        "To record each delivery and let the site manager check its weight.",
        "To keep accurate records of the plastic each group collects, and to report on them to Chemolex and its partners as totals.",
        "To keep the app secure and to fix problems.",
      ],
      "We do not sell your information or use it for advertising.",
    ],
  },
  {
    heading: "Who can see it",
    blocks: [
      [
        "You: your own account and deliveries.",
        "Site managers: the deliveries recorded at their sites, with your name and the photos, so they can check them.",
        "Members of your group: the group's totals and delivery records.",
        "Recyclers: only totals of checked material at each site, never your name or contact details.",
        "Chemolex administrators: all accounts and deliveries, to run the programme.",
        "Service providers that run Takalex for us, only to provide their service: Supabase (database, sign-in and photo storage), Netlify (the website) and the email and SMS services that send codes and password reset messages.",
      ],
    ],
  },
  {
    heading: "Where it is kept and how it is protected",
    blocks: [
      "Takalex's data is stored with Supabase on servers in the European Union (France). Information travels over encrypted connections, and each person can only see what their role allows.",
    ],
  },
  {
    heading: "How long we keep it",
    blocks: [
      "We keep your account while you use Takalex. Delivery records are kept as Chemolex's record of the plastic collected.",
      "If your account is deleted, we remove your name, phone number, email, sign-in and delivery photos. The delivery records themselves (material, weights, dates and site) are kept without your name, for Chemolex's records.",
    ],
  },
  {
    heading: "Your rights",
    blocks: [
      "Under Kenya's Data Protection Act, 2019, you can ask to see the information we hold about you, to correct it, or to delete it. To do so, email us. You can also complain to the Office of the Data Protection Commissioner.",
      "To delete your account, see \"Delete your account\" in the app or on our website.",
    ],
  },
  {
    heading: "Children",
    blocks: ["Takalex is for adults (18 and over) taking part in Chemolex's collection programme."],
  },
  {
    heading: "Changes",
    blocks: [`If we change this policy we will update it here and change the date below. Last updated ${LEGAL_UPDATED}.`],
  },
];

export const DELETE_SECTIONS: LegalSection[] = [
  {
    heading: "How to ask",
    blocks: [
      `Email ${CONTACT_EMAIL} with the subject "${DELETE_EMAIL_SUBJECT}". Write your full name, the phone number or email you sign in with, and your group or site.`,
      "If you cannot email, ask your site manager or the Chemolex office to send the request for you.",
      "Before deleting, we may contact you on the phone number or email of the account to confirm the request is yours.",
    ],
  },
  {
    heading: "What we delete",
    blocks: [
      [
        "Your sign-in, so the account can no longer be used.",
        "Your name, phone number and email.",
        "The photos of your deliveries.",
        "Your access requests and invitations.",
      ],
    ],
  },
  {
    heading: "What we keep",
    blocks: [
      "The delivery records themselves (material, weights, dates and site) are kept without your name, because they are Chemolex's record of the plastic collected.",
      "Deliveries still waiting to upload on your phone are lost when the account is deleted, so let them upload first.",
    ],
  },
  {
    heading: "How long it takes",
    blocks: [`We complete deletion within 30 days of confirming your request, and tell you when it is done. Questions: ${CONTACT_EMAIL}.`],
  },
];

// The address opened by "Email us" on the deletion page.
export function deletionMailto(): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(DELETE_EMAIL_SUBJECT)}`;
}
