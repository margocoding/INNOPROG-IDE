import { isPlainDirectTask, prepareDirectTask } from "./services/directTaskEntry";
import { prefetchDirectTask } from "./services/initialTask";

// The startup script and React share this module instance, including an ID return.
export const entry = prepareDirectTask();
void entry?.then(result => {
  if (result === "ready") prefetchDirectTask();
});

// Without the ID redirect flow, api.getTask performs the regular session
// check itself. Keep guest, room, embedded and launch-code URLs untouched.
if (process.env.REACT_APP_INNOPROG_ID !== "1" && isPlainDirectTask()) {
  prefetchDirectTask();
}
