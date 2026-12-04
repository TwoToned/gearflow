import { toast } from "sonner";

/** Copies `text` to the clipboard and says so; a blocked clipboard is toasted, never silent. */
export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}`);
  } catch {
    toast.error("Could not copy. Your browser blocked the clipboard.");
  }
}
