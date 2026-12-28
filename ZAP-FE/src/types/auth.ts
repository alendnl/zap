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
  faceEnrolled?: boolean;
  faceEnrolledAt?: string | null;
  createdAt: string;
}

export interface FaceStatusResponse {
  faceEnrolled: boolean;
  faceEnrolledAt?: string | null;
  student?: Student | null;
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

export interface AuthMeResponse {
  student: Student;
  isAdmin: boolean;
  faceAuthEnabled: boolean;
}
