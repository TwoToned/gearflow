"use client";
// use-client: interactive form (react-hook-form + client validation) (R-8.1.1)

import { useMemo, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { FolderOpen, Folder, FolderTree, Plus, Search } from "lucide-react";
import { toast } from "sonner";

import { categorySchema, type CategoryFormValues } from "@/lib/validations/category";
import { useCategoryWrites } from "@/hooks/use-category-writes";
import { useCategoryCounts } from "@/hooks/use-category-counts";
import { useCategories } from "@/hooks/use-categories";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { Button } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { useDeleteCategory } from "@/components/assets/category/use-delete-category";
import { buildCategoryListRowActions } from "@/lib/row-actions/category-record";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCanDo } from "@/lib/use-permissions";
import { RequirePermission } from "@/components/auth/require-permission";
import { useActiveOrganization } from "@/lib/auth-client";
import { PageHeader } from "@/components/layout/page-header";
import { FadeIn } from "@/components/ui/motion";
import { cn, focusRing } from "@/lib/utils";

export default function CategoriesPage() {
  return (
    <RequirePermission resource="model" action="read">
      <CategoriesContent />
    </RequirePermission>
  );
}

function CategoriesContent() {
  const canCreate = useCanDo("model", "create");
  const canUpdate = useCanDo("model", "update");
  const canDelete = useCanDo("model", "delete");
  const router = useRouter();
  const deleteCategory = useDeleteCategory();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [parentId, setParentId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  // Reactive category list straight from Convex (auto-updates on create/update/
  // delete). Model/kit counts stay cross-domain (Prisma) via a separate, non-
  // reactive query; children counts derive from the flat reactive list itself —
  // mirrors CategoryManager.
  const allCategories = useCategories(orgId);
  const isLoading = allCategories === undefined;
  const categoryCounts = useCategoryCounts(orgId);
  const categories = useMemo(() => {
    const source = allCategories ?? [];
    const childCount = new Map<string, number>();
    for (const c of source) if (c.parentId) childCount.set(c.parentId, (childCount.get(c.parentId) ?? 0) + 1);
    const sorted = [...source].sort((a, b) => {
      const so = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return so !== 0 ? so : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return sorted.map((c) => ({
      ...c,
      _count: {
        models: categoryCounts?.[c.id]?.models ?? 0,
        kits: categoryCounts?.[c.id]?.kits ?? 0,
        children: childCount.get(c.id) ?? 0,
      },
    }));
  }, [allCategories, categoryCounts]);

  const form = useForm<CategoryFormValues>({
    resolver: zodResolver(categorySchema),
    defaultValues: { name: "", description: "", icon: "", sortOrder: 0 },
  });

  const writes = useCategoryWrites();
  const createMutation = useServerMutation({
    mutationFn: (data: CategoryFormValues) => writes.create(data),
    onSuccess: () => {
      toast.success("Category created");
      resetForm();
    },
    onError: (e) => toast.error(e.message),
  });

  function resetForm() {
    form.reset({ name: "", description: "", icon: "", sortOrder: 0 });
    setParentId(null);
    setDialogOpen(false);
  }

  function openCreate(parentCategoryId?: string) {
    resetForm();
    if (parentCategoryId) {
      setParentId(parentCategoryId);
    }
    setDialogOpen(true);
  }

  function onSubmit(data: CategoryFormValues) {
    createMutation.mutate({ ...data, parentId });
  }

  /** The row's ⋯: the record page's own verbs (`buildCategoryListRowActions`). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rowMenu(cat: any, depth: number): ActionMenuSpec {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parentName = depth === 0 ? null : ((categories as any[]).find((c) => c.id === cat.parentId)?.name ?? null);
    return buildCategoryListRowActions({
      name: cat.name,
      counts: cat._count,
      parentName,
      topLevel: depth === 0,
      onAddSubcategory: canCreate ? () => openCreate(cat.id) : undefined,
      onEdit: canUpdate ? () => router.push(`/assets/categories/${cat.id}?edit=1`) : undefined,
      onDelete: canDelete ? () => void deleteCategory(cat) : undefined,
    });
  }

  // Build flat list with parents followed by their children (indented)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const topLevel = (categories as any[]).filter((c) => !c.parentId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const childrenOf = (id: string) => (categories as any[]).filter((c) => c.parentId === id);

  // Build ordered rows: parent, then children, then next parent...
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: { category: any; depth: number }[] = [];
  for (const parent of topLevel) {
    rows.push({ category: parent, depth: 0 });
    for (const child of childrenOf(parent.id)) {
      rows.push({ category: child, depth: 1 });
    }
  }

  // Filter by search
  const filteredRows = search
    ? rows.filter((r) => r.category.name.toLowerCase().includes(search.toLowerCase()))
    : rows;

  return (
    <FadeIn>
    <div className="space-y-4">
      <PageHeader
        title="Categories"
        description="Group gear by type — audio, lighting, video, staging."
        actions={canCreate ? (
          <Button onClick={() => openCreate()}>
            <Plus className="h-4 w-4" />
            New category
          </Button>
        ) : undefined}
      />

      {/* Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
          <Input
            placeholder="Search categories…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-[var(--r)] border border-line overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="hidden sm:table-cell">Description</TableHead>
              <TableHead className="text-right">Models</TableHead>
              <TableHead className="text-right hidden sm:table-cell">Kits</TableHead>
              <TableHead className="text-right hidden md:table-cell">Subcategories</TableHead>
              <TableHead className="hidden lg:table-cell">Tags</TableHead>
              {(canUpdate || canDelete || canCreate) && (
                <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <TableRow key={`skeleton-${i}`}>
                  <TableCell colSpan={7}>
                    <div className="h-5 w-full animate-pulse rounded-[var(--r)] bg-elev" />
                  </TableCell>
                </TableRow>
              ))
            ) : filteredRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-12">
                  <div className="flex flex-col items-center gap-2 text-center">
                    <FolderOpen className="h-10 w-10 text-muted" />
                    <p className="text-ui-text text-ink-2">{search ? "No matching categories" : "No categories yet"}</p>
                    <p className="text-caption text-muted">
                      {search ? "Try a different search." : "Group your gear by type — audio, lighting, video, staging."}
                    </p>
                    {!search && canCreate && (
                      <Button size="sm" className="mt-2" onClick={() => openCreate()}>
                        <Plus className="h-4 w-4" />
                        Create first category
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              filteredRows.map(({ category: cat, depth }) => (
                <TableRow key={cat.id}>
                  <TableCell>
                    <div className="flex items-center gap-2" style={{ paddingLeft: depth * 24 }}>
                      {cat.icon ? (
                        <span className="text-base">{cat.icon}</span>
                      ) : depth === 0 ? (
                        <Folder className="h-4 w-4 text-muted" />
                      ) : (
                        <FolderTree className="h-4 w-4 text-muted" />
                      )}
                      <Link
                        href={`/assets/categories/${cat.id}`}
                        className={cn("font-medium text-ink hover:text-red-text transition-colors rounded-sm", focusRing)}
                      >
                        {cat.name}
                      </Link>
                    </div>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell text-muted max-w-[200px] truncate">
                    {cat.description || "\u2014"}
                  </TableCell>
                  {/* Plain counts, one style (the Models list's `Owned`): a zero is a muted 0; a subcategory has no
                      subcategories of its own, so that cell is a dash (does not apply), not a 0. */}
                  <TableCell className={cn("text-right t-data", cat._count.models === 0 && "text-muted")}>{cat._count.models}</TableCell>
                  <TableCell className={cn("text-right hidden sm:table-cell t-data", cat._count.kits === 0 && "text-muted")}>{cat._count.kits}</TableCell>
                  <TableCell className={cn("text-right hidden md:table-cell t-data", (depth > 0 || cat._count.children === 0) && "text-muted")}>
                    {depth > 0 ? "\u2014" : cat._count.children}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {cat.tags?.map((tag: string) => (
                        <Badge key={tag} status="neutral">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  {(canUpdate || canDelete || canCreate) && (
                    <TableCell className="text-right">
                      <ActionMenu spec={rowMenu(cat, depth)} label={`${cat.name} actions`} />
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{parentId ? "New subcategory" : "New category"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cat-name">Name</Label>
              <Input id="cat-name" {...form.register("name")} placeholder="e.g. Audio" aria-invalid={!!form.formState.errors.name} />
              {form.formState.errors.name && (
                <p className="text-caption text-t-out">{form.formState.errors.name.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-icon">Icon</Label>
              <Input id="cat-icon" {...form.register("icon")} placeholder="🎤" className="w-20" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-desc">Description</Label>
              <Textarea id="cat-desc" {...form.register("description")} placeholder="Optional description" rows={2} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-sort">Sort order</Label>
              <Input id="cat-sort" type="number" {...form.register("sortOrder")} className="w-24" />
            </div>
            {parentId && (
              <p className="text-caption text-muted">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                Subcategory of: {(categories as any[]).find((c) => c.id === parentId)?.name}
              </p>
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="line" type="button" onClick={resetForm}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" loading={createMutation.isPending}>
                Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
    </FadeIn>
  );
}
