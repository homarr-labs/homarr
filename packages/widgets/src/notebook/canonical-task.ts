export interface NotebookTaskChange {
  taskIndex: number;
  checked: boolean;
}

const parseNotebook = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return { body, tasks: body.querySelectorAll('li[data-type="taskItem"]') };
};

const setTaskChecked = (taskItem: Element, checked: boolean) => {
  taskItem.setAttribute("data-checked", String(checked));
  const checkbox = taskItem.querySelector('input[type="checkbox"]');
  if (checkbox instanceof HTMLInputElement) {
    if (checked) checkbox.setAttribute("checked", "checked");
    else checkbox.removeAttribute("checked");
  }
};

export const updateNotebookTaskChecked = (html: string, { taskIndex, checked }: NotebookTaskChange) => {
  const { body, tasks } = parseNotebook(html);
  const task = tasks.item(taskIndex);
  if (!task) return html;
  setTaskChecked(task, checked);
  return body.innerHTML;
};

export const reapplyNotebookTaskChecked = (
  previous: string,
  latest: string,
  { taskIndex, checked }: NotebookTaskChange,
) => {
  const { body, tasks } = parseNotebook(previous);
  const { tasks: latestTasks } = parseNotebook(latest);
  const target = tasks.item(taskIndex);
  if (!target || tasks.length !== latestTasks.length) return;

  // Tasks have no stable IDs. Only reuse the index if checkbox changes alone
  // reproduce the exact saved note and the target cannot be mistaken for a duplicate.
  for (const [index, task] of tasks.entries()) {
    if (task !== target && task.textContent === target.textContent) return;
    const state = latestTasks.item(index).getAttribute("data-checked");
    if (state !== task.getAttribute("data-checked")) setTaskChecked(task, state === "true");
  }
  if (body.innerHTML !== latest) return;
  setTaskChecked(target, checked);
  return body.innerHTML;
};
