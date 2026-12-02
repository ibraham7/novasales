import { stockCatalog } from "@/modules/commerce/stock-catalog";
import { formatDateTime } from "@/lib/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import {
  BadgeDollarSign,
  Check,
  Clock3,
  Plus,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "@/lib/toast";

import {
  cancelSalesOrder,
  deleteSalesOrder,
  getSalesOrderAbilities,
  confirmSalesOrder,
  createSalesOrder,
  getSalesStats,
  listProducts,
  listSalesOrders,
} from "@/modules/commerce";

import { listContacts } from "@/modules/crm";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ProductLotPicker } from "@/components/commerce/product-lot-picker";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/sales")({
  head: () => ({
    meta: [
      {
        title: "المبيعات والطلبات - NovaSales",
      },
    ],
  }),

  component: SalesPage,
});

type Product = {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  currency: string;
  minimum_price?: number;
  images?: string[];
  sales_inventory?: { quantity: number } | { quantity: number }[];
};

type OrderLine = {
  productId: string;
  quantity: number;
  soldUnitPrice: number;
};

function stockOf(product: Product) {
  const inv = product.sales_inventory;

  if (Array.isArray(inv)) {
    return Number(inv[0]?.quantity ?? 0);
  }

  return Number(inv?.quantity ?? 0);
}

function money(value: number, currency = "USD") {
  try {
    return new Intl.NumberFormat("ar", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function SalesPage() {
  const qc = useQueryClient();

  const fetchOrders = useServerFn(listSalesOrders);
  const fetchStats = useServerFn(getSalesStats);
  const fetchProducts = useServerFn(listProducts);
  const fetchContacts = useServerFn(listContacts);

  const createOrder = useServerFn(createSalesOrder);
  const confirmOrder = useServerFn(confirmSalesOrder);
  const cancelOrder = useServerFn(cancelSalesOrder);
  const deleteOrder = useServerFn(deleteSalesOrder);
  const fetchAbilities = useServerFn(getSalesOrderAbilities);

  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const [contactId, setContactId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<OrderLine[]>([]);

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["sales-orders"],
    queryFn: () => fetchOrders(),
  });

  const { data: stats } = useQuery({
    queryKey: ["sales-stats"],
    queryFn: () => fetchStats(),
  });

  const { data: products = [] } = useQuery({
    queryKey: ["sales-products-order"],
    queryFn: async () =>
      stockCatalog(
        await fetchProducts({
          data: {
            activeOnly: true,
          },
        }),
      ),
  });

  const { data: contacts = [] } = useQuery({
    queryKey: ["sales-contacts"],
    queryFn: () =>
      fetchContacts({
        data: {
          search: "",
        },
      }),
  });

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();

    if (!q) return orders as any[];

    return (orders as any[]).filter((order) => {
      return (
        order.contact_name?.toLowerCase().includes(q) ||
        order.contact_phone?.includes(q) ||
        order.sales_rep_name?.toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q)
      );
    });
  }, [orders, search]);

  const selectedProducts = useMemo(() => {
    return lines
      .map((line) => {
        const product = (products as Product[]).find((p) => p.id === line.productId);

        return product
          ? {
              ...line,
              product,
            }
          : null;
      })
      .filter(Boolean) as Array<OrderLine & { product: Product }>;
  }, [lines, products]);

  const orderTotal = selectedProducts.reduce(
    (sum, line) => sum + line.quantity * line.soldUnitPrice,
    0,
  );

  const orderOriginal = selectedProducts.reduce(
    (sum, line) => sum + line.quantity * Number(line.product.price),
    0,
  );

  const discount = Math.max(0, orderOriginal - orderTotal);

  function addProduct(product: Product) {
    const stock = stockOf(product);

    if (stock <= 0) {
      toast.error("هذا المنتج غير متوفر في المخزون");
      return;
    }

    setLines((old) => {
      const exists = old.find((line) => line.productId === product.id);

      if (exists) {
        if (exists.quantity >= stock) {
          toast.error(`المتوفر من ${product.name}: ${stock}`);

          return old;
        }

        return old.map((line) =>
          line.productId === product.id
            ? {
                ...line,
                quantity: line.quantity + 1,
              }
            : line,
        );
      }

      return [
        ...old,
        {
          productId: product.id,
          quantity: 1,
          soldUnitPrice: Number(product.price),
        },
      ];
    });
  }

  function resetForm() {
    setContactId("");
    setNotes("");
    setLines([]);
  }

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!contactId) {
        throw new Error("اختر العميل");
      }

      if (!lines.length) {
        throw new Error("أضف منتجًا واحدًا على الأقل");
      }

      return createOrder({
        data: {
          contactId,
          notes: notes.trim() || null,
          items: lines.map((line) => ({
            ...line,
            productId: (products as any[]).find((p) => p.id === line.productId)?.sourceProductId,
            batchId: line.productId,
          })),
        },
      });
    },

    onSuccess: () => {
      toast.success("تم إنشاء الطلب وحجز الكمية، بانتظار التأكيد");
      // The order holds its stock now, so the shown quantities change.
      qc.invalidateQueries({ queryKey: ["sales-products"] });
      qc.invalidateQueries({ queryKey: ["sales-products-order"] });
      qc.invalidateQueries({ queryKey: ["chat-order-products"] });

      resetForm();
      setOpen(false);

      qc.invalidateQueries({
        queryKey: ["sales-orders"],
      });

      qc.invalidateQueries({
        queryKey: ["sales-stats"],
      });
    },

    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء الطلب");
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (orderId: string) =>
      confirmOrder({
        data: {
          orderId,
        },
      }),

    onSuccess: () => {
      toast.success("تم تأكيد البيع وخصم الكمية من المخزون");
      qc.invalidateQueries({ queryKey: ["sales-reports"] });
      qc.invalidateQueries({ queryKey: ["sales-performance"] });
      qc.invalidateQueries({ queryKey: ["sales-products-order"] });
      qc.invalidateQueries({ queryKey: ["chat-order-products"] });

      qc.invalidateQueries({
        queryKey: ["sales-orders"],
      });

      qc.invalidateQueries({
        queryKey: ["sales-stats"],
      });

      qc.invalidateQueries({
        queryKey: ["sales-products"],
      });

      qc.invalidateQueries({
        queryKey: ["sales-products-order"],
      });
    },

    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "تعذر تأكيد البيع");
    },
  });

  const [cancelling, setCancelling] = useState<any | null>(null);
  const cancelMutation = useMutation({
    mutationFn: (orderId: string) => cancelOrder({ data: { orderId } }),
    onSuccess: () => {
      toast.success("تم إلغاء الطلب وإرجاع الكمية للمخزون");
      setCancelling(null);
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      qc.invalidateQueries({ queryKey: ["sales-stats"] });
      qc.invalidateQueries({ queryKey: ["sales-products"] });
      qc.invalidateQueries({ queryKey: ["sales-products-order"] });
      qc.invalidateQueries({ queryKey: ["chat-order-products"] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "تعذر إلغاء الطلب");
    },
  });

  const { data: abilities } = useQuery({
    queryKey: ["sales-order-abilities"],
    queryFn: () => fetchAbilities(),
    staleTime: 5 * 60 * 1000,
  });
  // A confirmed sale can be deleted only by the owner or a supervisor; other orders by whoever sees them.
  const canDelete = (order: any) => order.status !== "confirmed" || !!abilities?.canDeleteConfirmed;
  const [deleting, setDeleting] = useState<any | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (orderId: string) => deleteOrder({ data: { orderId } }),
    onSuccess: () => {
      toast.success(
        deleting?.status === "cancelled" ? "تم حذف الطلب" : "تم حذف الطلب وإرجاع الكمية للمخزون",
      );
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["sales-orders"] });
      qc.invalidateQueries({ queryKey: ["sales-stats"] });
      qc.invalidateQueries({ queryKey: ["sales-products"] });
      qc.invalidateQueries({ queryKey: ["sales-products-order"] });
      qc.invalidateQueries({ queryKey: ["chat-order-products"] });
      qc.invalidateQueries({ queryKey: ["sales-reports"] });
      qc.invalidateQueries({ queryKey: ["sales-performance"] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "تعذر حذف الطلب");
    },
  });
  const deletingQty =
    deleting?.sales_order_items?.reduce((sum: number, item: any) => sum + Number(item.quantity), 0) ?? 0;

  return (
    <div className="max-w-7xl mx-auto p-4 md:p-8" dir="rtl">
      <AlertDialog
        open={!!deleting}
        onOpenChange={(value) => !value && !deleteMutation.isPending && setDeleting(null)}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting?.status === "confirmed" ? "حذف البيع؟" : "حذف الطلب؟"}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.status === "confirmed"
                ? `سيُحذف بيع ${deleting?.contact_phone ?? deleting?.contact_name ?? ""} من المبيعات والإحصائيات، وترجع ${deletingQty} قطعة إلى المخزون.`
                : deleting?.status === "cancelled"
                  ? `سيُحذف الطلب الملغي ${deleting?.contact_phone ?? deleting?.contact_name ?? ""} من القائمة.`
                  : `سيُحذف طلب ${deleting?.contact_phone ?? deleting?.contact_name ?? ""}، وترجع أي كمية محجوزة له إلى المخزون.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>تراجع</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => deleting && deleteMutation.mutate(deleting.id)}
            >
              {deleteMutation.isPending ? "جارِ الحذف..." : "حذف"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!cancelling}
        onOpenChange={(value) => !value && !cancelMutation.isPending && setCancelling(null)}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>إلغاء الطلب؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيُلغى طلب {cancelling?.contact_phone ?? cancelling?.contact_name} وتعود الكمية المحجوزة إلى المخزون.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelMutation.isPending}>تراجع</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={cancelMutation.isPending}
              onClick={() => cancelling && cancelMutation.mutate(cancelling.id)}
            >
              {cancelMutation.isPending ? "جارِ الإلغاء..." : "إلغاء الطلب"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold">المبيعات والطلبات</h1>

          <p className="text-muted-foreground mt-1">
            إنشاء المبيعات ومتابعة الطلبات والخصومات والمخزون.
          </p>
        </div>

        <Button data-tour="sales-new" onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4 ml-2" />
          عملية بيع جديدة
        </Button>
      </div>

      <div data-tour="sales-stats" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5 mb-8">
        <Stat title="إجمالي المبيعات" value={money(stats?.revenue ?? 0)} icon={BadgeDollarSign} />

        <Stat title="المبيعات المؤكدة" value={stats?.confirmedOrders ?? 0} icon={Check} />

        <Stat title="بانتظار التأكيد" value={stats?.draftOrders ?? 0} icon={Clock3} />

        <Stat title="العملاء المشترون" value={stats?.customers ?? 0} icon={Users} />

        <Stat title="إجمالي الخصومات" value={money(stats?.discounts ?? 0)} icon={Tag} />
      </div>

      <Card>
        <CardContent className="p-5">
          <div className="relative mb-5">
            <Search className="absolute right-3 top-3 h-4 w-4 text-muted-foreground" />

            <Input
              className="pr-9"
              data-tour="sales-search"
              placeholder="بحث باسم العميل أو المندوب..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {isLoading ? (
            <div className="py-16 text-center text-muted-foreground">جارِ تحميل المبيعات...</div>
          ) : !filteredOrders.length ? (
            <div className="py-16 text-center">
              <ShoppingCart className="h-10 w-10 mx-auto mb-3 text-muted-foreground" />

              <p className="font-medium">لا توجد عمليات بيع حتى الآن</p>

              <p className="text-sm text-muted-foreground mt-1">أنشئ أول عملية بيع للبدء.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((order: any) => (
                <div key={order.id} data-tour="sales-order" className="relative border rounded-xl p-4">
                  {canDelete(order) && (
                    <Button
                      data-tour="sales-delete"
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={order.status === "confirmed" ? "حذف البيع" : "حذف الطلب"}
                      aria-label={order.status === "confirmed" ? "حذف البيع" : "حذف الطلب"}
                      className="absolute left-2 top-2 h-9 w-9 text-destructive hover:bg-destructive/10"
                      onClick={() => setDeleting(order)}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="pl-10 lg:pl-0">
                      <div className="flex items-center gap-2">
                        <div>
                          <p className="font-semibold" dir="ltr">{order.contact_phone ?? order.contact_name}</p>
                          {order.contact_phone && (
                            <p className="text-xs text-muted-foreground">{order.contact_name}</p>
                          )}
                        </div>

                        <Badge
                          variant={
                            order.status === "confirmed"
                              ? "default"
                              : order.status === "cancelled"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {order.status === "confirmed"
                            ? "تم البيع"
                            : order.status === "cancelled"
                              ? "ملغي"
                              : "بانتظار التأكيد"}
                        </Badge>
                      </div>

                      <div className="text-sm text-muted-foreground mt-2">
                        المندوب: {order.sales_rep_name}
                      </div>

                      <div className="text-xs text-muted-foreground mt-1">
                        {formatDateTime(order.created_at)}
                      </div>
                    </div>

                    {/* Wraps on phones: the figures stay on one line and the buttons drop below them at full width. */}
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 min-w-0">
                      <div>
                        <p className="text-xs text-muted-foreground">المنتجات</p>

                        <p className="font-semibold">
                          {order.sales_order_items?.reduce(
                            (sum: number, item: any) => sum + Number(item.quantity),
                            0,
                          ) ?? 0}
                        </p>
                      </div>

                      <div>
                        <p className="text-xs text-muted-foreground">الخصم</p>

                        <p className="font-semibold">
                          {money(Number(order.discount_total), order.currency)}
                        </p>
                      </div>

                      <div>
                        <p className="text-xs text-muted-foreground">الإجمالي</p>

                        <p className="font-bold text-lg">
                          {money(Number(order.total), order.currency)}
                        </p>
                      </div>

                      {order.status === "draft" && (
                        <div className="flex gap-2 w-full sm:w-auto">
                          <Button validate
                            data-tour="sales-confirm"
                            className="flex-1 sm:flex-none"
                            onClick={() => confirmMutation.mutate(order.id)}
                            disabled={confirmMutation.isPending}
                          >
                            <Check className="h-4 w-4 ml-2" />
                            تأكيد البيع
                          </Button>

                          <Button
                            data-tour="sales-cancel"
                            variant="outline"
                            className="flex-1 sm:flex-none"
                            onClick={() => setCancelling(order)}
                            disabled={cancelMutation.isPending}
                          >
                            <X className="h-4 w-4 ml-2" />
                            إلغاء الطلب
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {!!order.sales_order_items?.length && (
                    <div className="mt-4 pt-4 border-t grid gap-2">
                      {order.sales_order_items.map((item: any) => (
                        <div key={item.id} className="flex justify-between gap-3 text-sm">
                          <span className="min-w-0">
                            {item.product_name}{" "}
                            {item.variant_label ? `— ${item.variant_label}` : ""}{" "}
                            {item.batch_code ? `— دفعة ${item.batch_code}` : ""}{" "}
                            {item.expires_on ? `— صلاحية ${item.expires_on}` : ""} × {item.quantity}
                          </span>

                          <span className="font-medium whitespace-nowrap shrink-0">
                            {money(Number(item.line_total), order.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);

          if (!value) resetForm();
        }}
      >
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle>عملية بيع جديدة</DialogTitle>
          </DialogHeader>

          <div className="space-y-6">
            <div className="space-y-2">
              <Label>العميل *</Label>

              <Select value={contactId} onValueChange={setContactId}>
                <SelectTrigger required aria-label="العميل">
                  <SelectValue placeholder="اختر العميل" />
                </SelectTrigger>

                <SelectContent>
                  {(contacts as any[]).map((contact) => (
                    <SelectItem key={contact.id} value={contact.id}>
                      {/* A flex gap, not a margin: the number is left-to-right inside right-to-left text,
                          so a margin lands on the wrong side and the two run together. */}
                      <span className="inline-flex items-center gap-2">
                        <span dir="ltr">{contact.phone || contact.name || "عميل بدون اسم"}</span>
                        {contact.phone && contact.name && (
                          <span className="text-xs text-muted-foreground">{contact.name}</span>
                        )}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="mb-3 block">المنتجات</Label>

              <ProductLotPicker
                lots={products as any[]}
                onAdd={(lot) => addProduct(lot as unknown as Product)}
              />
            </div>

            {!!selectedProducts.length && (
              <div className="space-y-3">
                <Label>تفاصيل الطلب</Label>

                {selectedProducts.map(({ product, ...line }) => (
                  <div
                    key={product.id}
                    className="grid grid-cols-1 md:grid-cols-[1fr_100px_150px_40px] gap-3 items-end border rounded-xl p-3"
                  >
                    <div>
                      <p className="font-medium">{product.name}</p>

                      <p className="text-xs text-muted-foreground">
                        السعر الأساسي: {money(Number(product.price), product.currency)}
                      </p>
                    </div>

                    <div>
                      <Label className="text-xs">الكمية</Label>

                      <Input
                        type="number"
                        min={1}
                        max={stockOf(product)}
                        value={line.quantity}
                        onChange={(e) => {
                          const quantity = Math.max(
                            1,
                            Math.min(stockOf(product), Number(e.target.value) || 1),
                          );

                          setLines((old) =>
                            old.map((x) =>
                              x.productId === product.id
                                ? {
                                    ...x,
                                    quantity,
                                  }
                                : x,
                            ),
                          );
                        }}
                      />
                    </div>

                    <div>
                      <Label className="text-xs">سعر البيع</Label>
                      <p className="text-xs text-muted-foreground">
                        الحد الأدنى: {money(Number(product.minimum_price ?? 0), product.currency)}
                      </p>

                      <Input
                        type="number"
                        min={Number(product.minimum_price ?? 0)}
                        max={Number(product.price)}
                        step="0.01"
                        value={line.soldUnitPrice}
                        onChange={(e) => {
                          const price = Math.max(0, Number(e.target.value) || 0);

                          setLines((old) =>
                            old.map((x) =>
                              x.productId === product.id
                                ? {
                                    ...x,
                                    soldUnitPrice: price,
                                  }
                                : x,
                            ),
                          );
                        }}
                      />
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() =>
                        setLines((old) => old.filter((x) => x.productId !== product.id))
                      }
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <Label>ملاحظات</Label>

              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="أي ملاحظات خاصة بعملية البيع..."
              />
            </div>

            {!!lines.length && (
              <div className="bg-muted/50 rounded-xl p-4 space-y-2">
                <div className="flex justify-between">
                  <span>السعر الأساسي</span>
                  <span>{money(orderOriginal, selectedProducts[0]?.product.currency)}</span>
                </div>

                <div className="flex justify-between text-muted-foreground">
                  <span>الخصم</span>
                  <span>{money(discount, selectedProducts[0]?.product.currency)}</span>
                </div>

                <div className="flex justify-between font-bold text-lg border-t pt-2">
                  <span>الإجمالي</span>
                  <span>{money(orderTotal, selectedProducts[0]?.product.currency)}</span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              إلغاء
            </Button>

            <Button validate
              onClick={() => { if (!lines.length) { toast.error("منتجات الطلب: أضف منتجًا واحدًا على الأقل"); return; } createMutation.mutate(); }}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? "جارِ الإنشاء..." : "إنشاء الطلب"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ title, value, icon: Icon }: { title: string; value: string | number; icon: any }) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{title}</p>

            <p className="text-2xl font-bold mt-1">{value}</p>
          </div>

          <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center">
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
