import { randomInt } from "node:crypto";
import type { PasswordGeneratorInterface } from "@/interfaces/services/PasswordGeneratorInterface";

/** 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I), from the operating system's secure random source (about 90 bits). */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export class RandomPasswordGenerator implements PasswordGeneratorInterface {
  generate(): string {
    return Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  }
}
