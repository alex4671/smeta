/**
 * The message a contractor sends to a customer. It is built from the same
 * title and formatted total the page shows, so the messenger preview and the
 * document cannot disagree. The links are ordinary https URLs and the panel
 * renders them as anchors: sharing works without JavaScript and on a phone,
 * where the messenger app takes over.
 */

export function buildShareMessage(title: string, totalLabel: string): string {
  return "Смета «" + title + "» на сумму " + totalLabel + ".";
}

/** WhatsApp's click-to-chat picker: no phone number, the owner chooses a chat. */
export function whatsappShareHref(message: string, url: string): string {
  return "https://wa.me/?text=" + encodeURIComponent(message + " " + url);
}

/** Telegram's share sheet: the URL is separate from the message text. */
export function telegramShareHref(message: string, url: string): string {
  const params = new URLSearchParams({ url, text: message });

  return "https://t.me/share/url?" + params.toString();
}
