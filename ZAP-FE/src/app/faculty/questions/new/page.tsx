import { redirect } from "next/navigation";

export default function FacultyNewQuestionRedirect() {
  redirect("/admin/questions?new=1");
}
