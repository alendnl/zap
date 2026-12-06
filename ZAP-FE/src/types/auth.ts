export interface Student {
  id: string;
  _id?: string;
  name: string;
  studentId: string;
  collegeName: string;
  passingYear?: number | null;
  email: string;
  role?: string;
  isAdmin?: boolean;
  createdAt: string;
}

export interface SignUpData {
  name: string;
  studentId: string;
  collegeName: string;
  passingYear?: number;
  email: string;
  password: string;
}

export interface LoginData {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  student: Student;
}
