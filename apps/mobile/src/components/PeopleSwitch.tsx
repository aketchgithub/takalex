import { router } from "expo-router";

import { Segmented } from "@/components/Segmented";

// Users · Invitations · Requests at the top of the admin People tab. Each
// section is its own screen in app/(admin)/(tabs)/people/; choosing another
// replaces the current one in place.
export type PeopleSection = "users" | "invitations" | "requests";

const SECTIONS: { value: PeopleSection; label: string }[] = [
  { value: "users", label: "Users" },
  { value: "invitations", label: "Invitations" },
  { value: "requests", label: "Requests" },
];

// "as any": the generated route types only learn new routes when Expo next starts.
const PATHS: Record<PeopleSection, string> = {
  users: "/(admin)/(tabs)/people",
  invitations: "/(admin)/(tabs)/people/invitations",
  requests: "/(admin)/(tabs)/people/requests",
};

export function PeopleSwitch({ current }: { current: PeopleSection }) {
  return (
    <Segmented
      name="People"
      options={SECTIONS}
      value={current}
      onChange={(section) => {
        if (section !== current) router.replace(PATHS[section] as any);
      }}
    />
  );
}
