// The browser editor and the server must accept the same schedule grammar.
import { tryParseDeclaredSchedule } from "agents/schedules/declared-timing";
export {
  parseDeclaredSchedule as parseDeclaredTaskSchedule,
  tryParseDeclaredSchedule as tryParseDeclaredTaskSchedule,
  validateTimezone,
  type ParsedDeclaredSchedule
} from "agents/schedules/declared-timing";
export type ParseDeclaredScheduleResult = ReturnType<
  typeof tryParseDeclaredSchedule
>;
