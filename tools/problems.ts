/** Why a package or library is refused. FORMAT.md explains each. */
export type Reason =
  | 'not-a-package' | 'not-a-library' | 'newer-format' | 'damaged' | 'dangerous-name'
  | 'wrong-address' | 'too-large' | 'wrong-json' | 'wrong-field' | 'missing-file'

export type Problem = {
  reason: Reason
  /** The file inside the package. */
  file?: string
  /** The field in that file, such as parts[0].title. */
  where?: string
  message: string
}

/** Stops the reading at once, because nothing after it makes sense. */
export class Refused extends Error {
  readonly problem: Problem
  constructor(problem: Problem) {
    super(problem.message)
    this.problem = problem
  }
}

/** What [read] gives, or the problem that stopped it. */
export function orRefused<T>(read: () => T): T | { answer: 'refused', problems: Problem[] } {
  try {
    return read()
  } catch (error) {
    if (error instanceof Refused) return { answer: 'refused', problems: [error.problem] }
    throw error
  }
}
