/** Stage 11: makes a random temporary password for an administrator reset. Implemented in src/services with a secure random source. */
export interface PasswordGeneratorInterface {
  generate(): string;
}
