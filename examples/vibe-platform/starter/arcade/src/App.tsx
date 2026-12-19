import { config } from "../server/config";
import { readCourse } from "./course";
import { Play } from "./Play";

const course = readCourse(config);
export function App() {
  if (!course)
    return (
      <p role="alert">Check the course in /server/config.ts. Each star must be reachable in one move.</p>
    );
  return <Play course={course} endpoint="/api/score" />;
}
