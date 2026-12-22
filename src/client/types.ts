// Hand-written response types, based on what the v2.1.0-stable and v2.1.1-stable servers actually return.

export interface SourcePermissions {
  view: boolean;
  download: boolean;
  modify: boolean;
  create: boolean;
  delete: boolean;
}

export interface UserScope {
  name: string;
  scope: string;
  permissions?: Partial<SourcePermissions>;
}

export interface SelfUser {
  username: string;
  permissions?: { admin?: unknown; api?: unknown; share?: unknown };
  scopes?: UserScope[];
}

export interface ResourceEntry {
  name: string;
  size: number;
  modified: string;
  type: string;
  hidden?: boolean;
}

export interface Resource extends ResourceEntry {
  path?: string;
  source?: string;
  files?: ResourceEntry[];
  folders?: ResourceEntry[];
  /** Only with content=true. null for binary or non-UTF-8 files. */
  content?: string | null;
}

export interface SearchResult {
  path: string;
  type: string;
  size: number;
  modified: string;
  source?: string;
}

export interface DuplicateFile {
  path: string;
  size: number;
  modified: string;
}

export interface DuplicateGroup {
  count?: number;
  size: number;
  /** Go encodes an empty slice as null. */
  files?: DuplicateFile[] | null;
}

export interface DuplicatesResponse {
  groups?: DuplicateGroup[] | null;
  incomplete?: boolean;
  reason?: string;
}
