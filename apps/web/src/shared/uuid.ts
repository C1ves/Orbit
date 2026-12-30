import { uuidv4 } from 'lib0/random'

// On HTTP addresses outside loopback, lib0 uses crypto.getRandomValues.
export const randomUUID = crypto.randomUUID?.bind(crypto) ?? uuidv4
