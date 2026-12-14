import { code } from "ts-poet";

/** Keeps delayed view reviews tied to the draft that produced them. */
const writeViewReviewGate = () => code`
export type ReviewedInput = Views.ProposalInput;
export type ReviewAttempt = { version: number; input: ReviewedInput };

export class ViewReviewGate {
  private version = 0;
  private accepted: { version: number; input: ReviewedInput; expectedId: string } | null = null;

  invalidate(): void {
    this.version++;
    this.accepted = null;
  }

  begin(input: ReviewedInput): ReviewAttempt {
    return { version: this.version, input };
  }

  accept(attempt: ReviewAttempt, expectedId: string): boolean {
    if (attempt.version !== this.version) return false;
    this.accepted = { ...attempt, expectedId };
    return true;
  }

  isCurrent(version: number): boolean {
    return version === this.version;
  }

  currentVersion(): number {
    return this.version;
  }

  saveRequest(): { input: ReviewedInput; expectedId: string } | null {
    if (!this.accepted || this.accepted.version !== this.version) return null;
    return { input: this.accepted.input, expectedId: this.accepted.expectedId };
  }
}
`;

export default writeViewReviewGate;
