// Saving a downloaded file. On the web the browser downloads it. On a
// phone it is written to the app's cache and Android's share sheet opens,
// so the admin can save it to Downloads or Drive, or send it on.

import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

export async function saveFile(name: string, bytes: Uint8Array, mimeType: string): Promise<void> {
  if (Platform.OS === "web") {
    const blob = new Blob([bytes as BlobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Saving files is not available on this phone.");
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}

// Web only: opens a printable page in a new tab and starts printing, where
// "Save as PDF" is one of the printers. Returns false when the browser
// blocked the new tab.
export function printHtml(html: string): boolean {
  if (Platform.OS !== "web") return false;
  const tab = window.open("", "_blank");
  if (!tab) return false;
  tab.document.open();
  tab.document.write(html);
  tab.document.close();
  tab.focus();
  setTimeout(() => tab.print(), 300);
  return true;
}

export const canPrint = Platform.OS === "web";
