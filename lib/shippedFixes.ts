import "server-only";
import { SITE, sendPlain } from "./alerts";
import { feedbackDb } from "./feedback";
import { payBounty } from "./players";
import { fixedReply, replyEmail } from "./replyEmail";

/* ------------------------------------------------------------------
 * Player-reported bugs, named by the change that fixes them.
 *
 * Add a line in the same pull request as the fix. A few minutes after it goes
 * live the player gets the bug bounty and, if they left an address, this email.
 * Each note is handled once, ever. Starting a copy for another city: empty this list.
 * ------------------------------------------------------------------ */

export interface ShippedFix {
  /** The note's number, shown in the /admin inbox and in the owner's email. */
  note: number;
  /** A few words copied from the note. If they don't match, nothing is sent, so a wrong number can't email a stranger. */
  quote: string;
  /** What we fixed, in a plain sentence or two the player will read. */
  fixed: string;
}

export const SHIPPED_FIXES: ShippedFix[] = [];

const plain = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Pays and answers the players whose bugs this version fixes. */
export async function announceFixes(fixes = SHIPPED_FIXES) {
  for (const fix of fixes) {
    try {
      const f = await feedbackDb().get(fix.note);
      if (!f) continue; // Deleted since.
      if (!plain(fix.quote) || !plain(f.message).includes(plain(fix.quote))) {
        console.error(`[fixes] note #${fix.note} doesn't contain the quote, skipped`);
        continue;
      }
      // Whoever pays the bounty sends the email, so restarts and overlapping servers can't send it twice.
      if (!(await payBounty(f.id, f.device))) continue;
      if (!f.email || f.repliedAt) {
        await feedbackDb().setDone(f.id, true);
        console.log(`[fixes] note #${f.id}: bounty paid, no email needed`);
        continue;
      }
      const reply = fixedReply(fix.fixed);
      const mail = replyEmail(f, reply, SITE);
      // If this fails the note stays open in the inbox, where Reply still works.
      if (!(await sendPlain(f.email, mail.subject, mail.html, mail.text))) throw new Error("email is off");
      await feedbackDb().setReplied(f.id, reply.message);
      console.log(`[fixes] note #${f.id}: bounty paid and email sent`);
    } catch (e) {
      console.error(`[fixes] note #${fix.note}`, e);
    }
  }
}
