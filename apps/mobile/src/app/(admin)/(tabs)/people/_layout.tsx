import { Stack } from "expo-router";

// The People tab: Users (index), Invitations and Requests, switched with the
// segmented control at the top of each (components/PeopleSwitch.tsx). A
// Stack without headers or animation, so switching replaces the section in
// place.
export default function PeopleLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: "none" }} />;
}
