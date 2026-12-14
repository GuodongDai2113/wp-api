import { forwardRef, type ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

/** 卡片根节点的属性。 */
export interface CardProps extends ComponentProps<"section"> {
  /** 卡片外部追加的类名。 */
  className?: string;
}

/** 渲染 shadcn/ui 卡片根节点。 */
export const Card = forwardRef<HTMLElement, CardProps>(function Card({ className, ...props }, ref) {
  return (
    <section
      ref={ref}
      className={cn("flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm", className)}
      {...props}
    />
  );
});

/** 渲染 shadcn/ui 卡片头部。 */
export function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div className={cn("grid auto-rows-min grid-rows-[auto_auto] items-start gap-1.5 px-6", className)} {...props} />
  );
}

/** 渲染 shadcn/ui 卡片标题。 */
export function CardTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("font-semibold leading-none", className)} {...props} />;
}

/** 渲染 shadcn/ui 卡片说明。 */
export function CardDescription({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

/** 渲染 shadcn/ui 卡片主体。 */
export function CardContent({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("px-6", className)} {...props} />;
}
