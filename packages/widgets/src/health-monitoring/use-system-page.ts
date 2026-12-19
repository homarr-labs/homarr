"use client";

import { useMemo, useState } from "react";

export function useSystemPage<T>(items: T[], capacity: number) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / capacity));
  const currentPage = Math.min(page, pages - 1);
  if (page !== currentPage) setPage(currentPage);
  const visible = useMemo(
    () => items.slice(currentPage * capacity, (currentPage + 1) * capacity),
    [items, currentPage, capacity],
  );
  return { currentPage, pages, setPage, visible };
}
