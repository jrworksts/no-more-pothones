import "server-only";
import { SITE, sendPlain } from "./alerts";
import { feedbackDb } from "./feedback";
import { payBounty } from "./players";
import { fixedReply, ideaReply, replyEmail } from "./replyEmail";

/* ------------------------------------------------------------------
 * Player-reported bugs and player ideas, named by the change that ships them.
 *
 * Add a line in the same pull request as the change. A few minutes after it goes
 * live the player gets the bug bounty (or the idea bonus) and, if they left an address, this email.
 * Each note is handled once, ever. Starting a copy for another city: empty this list.
 * ------------------------------------------------------------------ */

export interface ShippedFix {
  /** The note's number, shown in the /admin inbox and in the owner's email. Without one, the quote must match exactly one note. */
  note?: number;
  /** A few words copied from the note. If they don't match, nothing is sent, so a wrong number can't email a stranger. */
  quote: string;
  /** What we fixed or built, in a plain sentence or two the player will read. */
  fixed: string;
  /** They sent an idea, not a bug: "Your idea is live!" and the Game Changer badge. */
  idea?: boolean;
}

export const SHIPPED_FIXES: ShippedFix[] = [
  {
    quote: "Another idea is to be able to update your reported potholes with photos from device too",
    fixed:
      "The map now opens facing north. The new location button at the top right takes you right to where you are. And you can add more photos to a pothole you already reported, from your camera or your gallery. Just open it on the map.",
    idea: true,
  },
];

const plain = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

async function findNote(fix: ShippedFix) {
  if (fix.note) return feedbackDb().get(fix.note);
  // Short quotes could match a stranger's note, so they need a number.
  const quote = plain(fix.quote);
  const hits = quote.length < 40 ? [] : (await feedbackDb().list(1000)).items.filter((f) => plain(f.message).includes(quote));
  if (hits.length !== 1) console.error(`[fixes] "${fix.quote.slice(0, 40)}" matches ${hits.length} notes, skipped`);
  return hits.length === 1 ? hits[0] : null;
}

/** Pays and answers the players whose bugs this version fixes, or whose ideas it adds. */
export async function announceFixes(fixes = SHIPPED_FIXES) {
  for (const fix of fixes) {
    try {
      const f = await findNote(fix);
      if (!f) continue; // Deleted since.
      if (!plain(fix.quote) || !plain(f.message).includes(plain(fix.quote))) {
        console.error(`[fixes] note #${f.id} doesn't contain the quote, skipped`);
        continue;
      }
      // Whoever pays the bounty sends the email, so restarts and overlapping servers can't send it twice.
      if (!(await payBounty(f.id, f.device, fix.idea ? "idea" : "bug"))) continue;
      if (!f.email || f.repliedAt) {
        await feedbackDb().setDone(f.id, true);
        console.log(`[fixes] note #${f.id}: bounty paid, no email needed`);
        continue;
      }
      const reply = fix.idea ? ideaReply(fix.fixed) : fixedReply(fix.fixed);
      const mail = replyEmail(f, reply, SITE);
      // If this fails the note stays open in the inbox, where Reply still works.
      if (!(await sendPlain(f.email, mail.subject, mail.html, mail.text))) throw new Error("email is off");
      await feedbackDb().setReplied(f.id, reply.message);
      console.log(`[fixes] note #${f.id}: bounty paid and email sent`);
    } catch (e) {
      console.error(`[fixes] note #${fix.note ?? fix.quote.slice(0, 40)}`, e);
    }
  }
}
