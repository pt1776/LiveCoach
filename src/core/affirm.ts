const norm = (t: string) => t.toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();

const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please do|put it in|ok put it in|okay put it in|yes please|yes do it|sure go ahead|alright)$/;
const NO = /^(no|nope|nah|don't|do not|not now|no thanks|no thank you|cancel|skip it|leave it)$/;

/** A short, clear "yes" to "Want me to put that in?". Anything longer or hedged is a new question. */
export function isAffirmative(text: string): boolean {
  return YES.test(norm(text));
}

/** A short, clear "no". */
export function isNegative(text: string): boolean {
  return NO.test(norm(text));
}
