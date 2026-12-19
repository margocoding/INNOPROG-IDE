export type TaskType = 'code' | 'paste';

export interface Task {
  id: number;
  module?: string;
  topic?: {
    id: number;
    name: string;
  };
  video?: {
    id: number;
    name: string;
  };
  title?: string;
  description: string;
  illustration?: { src: string; alt: string };
  points?: number;
  type?: TaskType;
  input_description?: string;
  output_description?: string;
  note?: string;
  task_type?: TaskType;
  has_multiple_tests?: boolean;
  has_public_example?: boolean;
  teacher_tests?: TeacherTaskTest[];
  examples?: Example[];
  initial_code?: string;
  editable_starter_code?: string;
  input_file?: { name: string; content: string; columns: string[]; rows: string[][] };
  editor_language?: string;
  submission_ui?: string;
  tests?: Test[];
  answers?: Answer[];
}

export type TeacherTaskTest =
  | { number: number; input: string; output?: string }
  | { number: number; append_code: string };

export interface Example {
  input: string;
  output: string;
  explanation?: string;
}

export interface Test {
  input: string;
  output: string;
}

export interface CodeCheckRequest {
  input_data: string;
  output_data: string;
  program: string;
  test_number: number;
  timeout: number;
  task_id?: number;
}

export interface RunCodeRequest {
  input_data?: string;
  program: string;
  timeout?: number;
  task_id?: number;
  include_sql_results?: boolean;
  export_sqlite?: boolean;
}

export interface SubmitRequest {
  user_id: number;
  task_id: number;
  program: string;
  answer_id: string;
}

export interface OutputImage {
  name: string;
  mime_type: "image/png" | "image/jpeg";
  base64: string;
}

export interface CheckResult {
  result: boolean;
  error?: string;
  output?: string;
  input?: string;
  transcript?: string;
  comment?: string;
  expected?: string;
  artifacts?: OutputImage[];
}

export interface SqlResult {
  columns: string[];
  rows: (string | null)[][];
  numeric_columns?: number[][];
}

export interface RunCodeResult extends CheckResult {
  sql_results?: SqlResult[];
  sqlite_archive?: string;
}

export interface TaskAnswerCheckRequest {
  client_id: string;
  answer_id: string;
  program: string;
}

export interface TaskAnswerCheckResult {
  result: boolean;
  message: string;
  status: number;
  completion_token?: string;
}

export interface Answer {
  id: number;
  code_before: string;
  code_after: string;
  input: string;
  output: string;
  hint: string;
  timeout: number;
}

export enum Language {
  JSON = 'json',
  CSS = 'css',
  MD = 'md',
  XML = 'xml',
  RUST = 'rust',
  PHP = 'php',
  GO = 'go',

  JAVA = 'java',
  JS = 'js',
  BASH = 'bash',
  CPP = 'cpp',
  SQL = 'sql',
  PY = 'py',
  DART = 'dart',
  HTML = 'html',
  DOCKERFILE = 'dockerfile',
  YAML = 'yaml'
}
