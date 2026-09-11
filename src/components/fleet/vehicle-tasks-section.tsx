"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import {
  createVehicleTask,
  completeVehicleTask,
  reopenVehicleTask,
  deleteVehicleTask,
} from "@/lib/actions/vehicle-tasks";
import { VEHICLE_TASK_TYPES, type VehicleTaskType } from "@/types/database";
import type { VehicleTaskRow } from "@/lib/vehicle-tasks/query";

const TYPE_KEY: Record<VehicleTaskType, string> = {
  tires: "taskTires",
  prepare_sale: "taskPrepareSale",
  cleaning: "taskCleaning",
  inspection_prep: "taskInspectionPrep",
  document: "taskDocument",
  other: "taskOther",
};

export function VehicleTasksSection({
  vehicleId,
  tasks,
  returnTo,
  showList = true,
  showAdd = true,
  canEdit = true,
}: {
  vehicleId: string;
  tasks: VehicleTaskRow[];
  /** Куда уйти после добавления — когда форма открыта отдельным экраном. */
  returnTo?: string;
  showList?: boolean;
  showAdd?: boolean;
  canEdit?: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [taskType, setTaskType] = useState<VehicleTaskType>("tires");
  const [dueDate, setDueDate] = useState("");

  function add() {
    if (!title.trim()) return;
    startTransition(async () => {
      await createVehicleTask({
        vehicleId,
        title: title.trim(),
        taskType,
        dueDate: dueDate || null,
      });
      setTitle("");
      setDueDate("");
      setTaskType("tires");
      if (returnTo) router.push(returnTo);
    });
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      {showList && (
        <>
      <p className="mb-3 text-sm font-semibold">{t("vehicleTasks")}</p>

      {tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noTasks")}</p>
      ) : (
        <ul className="space-y-2">
          {tasks.map((task) => {
            const done = task.status === "done";
            return (
              <li
                key={task.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-border p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className={`font-medium ${done ? "text-muted-foreground line-through" : ""}`}>
                    {task.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(TYPE_KEY[task.task_type])}
                    {task.due_date ? ` · ${task.due_date}` : ""}
                    {task.assigneeName ? ` · ${task.assigneeName}` : ""}
                    {task.authorName ? <> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {task.authorName}</> : ""}
                  </p>
                </div>
                <div className={`flex shrink-0 items-center gap-2 ${canEdit ? "" : "hidden"}`}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      startTransition(() =>
                        done
                          ? reopenVehicleTask(task.id, vehicleId)
                          : completeVehicleTask(task.id, vehicleId),
                      )
                    }
                    className="text-xs text-accent hover:underline"
                  >
                    {done ? t("taskReopen") : t("taskDone")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => startTransition(() => deleteVehicleTask(task.id, vehicleId))}
                    className="text-xs text-muted-foreground hover:text-danger"
                    aria-label={t("delete")}
                  >
                    ✕
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
        </>
      )}

      {showAdd && (
      <div className={`space-y-3 ${showList ? "border-t border-border pt-3" : ""}`}>
        {showList && (
          <p className="text-xs font-semibold text-muted-foreground">{t("addTask")}</p>
        )}
        <div>
          <Label htmlFor="task_title">{t("taskTitle")}</Label>
          <Input
            id="task_title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("taskTitle")}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="task_type">{t("taskType")}</Label>
            <Select
              id="task_type"
              value={taskType}
              onChange={(e) => setTaskType(e.target.value as VehicleTaskType)}
            >
              {VEHICLE_TASK_TYPES.map((tt) => (
                <option key={tt} value={tt}>
                  {t(TYPE_KEY[tt])}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="task_due">{t("taskDue")}</Label>
            <Input id="task_due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>
        <Button type="button" onClick={add} loading={pending} disabled={!title.trim()} className="w-full">
          {t("addTask")}
        </Button>
      </div>
      )}
    </section>
  );
}
