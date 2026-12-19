import type {
  DocumentSessionRecord,
  UpdateDocumentSessionInput
} from '../database/repositories/document-session-repository'
import { DocumentSessionRepository } from '../database/repositories/document-session-repository'
import { existsSync } from 'node:fs'

export class DocumentSessionService {
  constructor(private readonly documentSessionRepository: DocumentSessionRepository) {}

  get(path: string): DocumentSessionRecord | null {
    return this.documentSessionRepository.get(path) ?? null
  }

  /**
   * The session table remembers the last document that was open, but the file
   * may have been deleted or moved since. Restoring a path that no longer
   * exists produced a hard error on every cold start, so the record is only
   * returned when the file is still there.
   */
  getLast(): DocumentSessionRecord | null {
    const record = this.documentSessionRepository.getLast()

    if (!record) {
      return null
    }

    if (!existsSync(record.path)) {
      return null
    }

    return record
  }

  update(input: UpdateDocumentSessionInput): DocumentSessionRecord {
    return this.documentSessionRepository.update(input)
  }
}
