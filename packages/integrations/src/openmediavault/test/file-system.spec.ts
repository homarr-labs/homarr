import { expect, test } from "vitest";

import { fileSystemSchema } from "../openmediavault-types";

test("keeps the device name separate from the trimmed filesystem label and ignores mount comments", () => {
  const reading = { used: "4.00 GiB", available: "4294967296", percentage: 50 };
  const { response } = fileSystemSchema.parse({
    response: [
      { ...reading, devicename: "md0", label: "  Media  ", comment: "Private mount notes" },
      { ...reading, devicename: "mmcblk0p2", label: "  ", comment: "System notes" },
      { ...reading, devicename: "sda1", label: null },
      { ...reading, devicename: "sdb1" },
    ],
  });

  expect(response).toEqual([
    { ...reading, devicename: "md0", label: "Media" },
    { ...reading, devicename: "mmcblk0p2" },
    { ...reading, devicename: "sda1" },
    { ...reading, devicename: "sdb1" },
  ]);
});
