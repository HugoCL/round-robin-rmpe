"use client";

import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import {
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	FieldLegend,
	FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { StartingCount } from "@/lib/assignmentCounts";
import type { PartTimeSchedule, Weekday } from "@/lib/reviewerAvailability";
import {
	PartTimeScheduleFields,
	scheduleFromSelection,
} from "./PartTimeScheduleFields";

interface AddReviewerDialogProps {
	onAddReviewer: (
		name: string,
		email: string,
		googleChatUserId?: string,
		partTimeSchedule?: PartTimeSchedule,
		startingCount?: StartingCount,
	) => Promise<boolean>;
	/** The count that puts a new member level with the team. */
	typicalCount: number;
	trigger?: React.ReactElement;
}

export function AddReviewerDialog({
	onAddReviewer,
	typicalCount,
	trigger,
}: AddReviewerDialogProps) {
	const t = useTranslations();
	const [newReviewerName, setNewReviewerName] = useState("");
	const [newReviewerEmail, setNewReviewerEmail] = useState("");
	const [isOpen, setIsOpen] = useState(false);
	const [isAdding, setIsAdding] = useState(false);
	const [googleChatUserId, setGoogleChatUserId] = useState("");
	const [partTimeEnabled, setPartTimeEnabled] = useState(false);
	const [workingDays, setWorkingDays] = useState<Weekday[]>([]);
	const [startingCount, setStartingCount] = useState<StartingCount>("typical");

	// unique ids for inputs
	const reviewerNameId = useId();
	const reviewerEmailId = useId();
	const reviewerChatId = useId();
	const startingCountLegendId = useId();

	const handleOpenChange = (open: boolean) => {
		setIsOpen(open);
		if (!open) {
			setNewReviewerName("");
			setNewReviewerEmail("");
			setGoogleChatUserId("");
			setPartTimeEnabled(false);
			setWorkingDays([]);
			setStartingCount("typical");
		}
	};

	const handleAddReviewer = async () => {
		if (
			!newReviewerName.trim() ||
			!newReviewerEmail.trim() ||
			(partTimeEnabled && workingDays.length === 0)
		) {
			return;
		}

		setIsAdding(true);
		try {
			const success = await onAddReviewer(
				newReviewerName.trim(),
				newReviewerEmail.trim(),
				googleChatUserId.trim() || undefined,
				scheduleFromSelection(partTimeEnabled, workingDays),
				startingCount,
			);
			if (success) handleOpenChange(false);
		} finally {
			setIsAdding(false);
		}
	};

	const handleKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === "Enter") {
			handleAddReviewer();
		}
	};

	const isInvalidPartTimeSelection =
		partTimeEnabled && workingDays.length === 0;

	return (
		<Dialog open={isOpen} onOpenChange={handleOpenChange}>
			<DialogTrigger
				render={
					trigger ?? (
						<Button variant="outline" size="sm">
							<UserPlus className="h-4 w-4 mr-2" />
							{t("pr.addReviewer")}
						</Button>
					)
				}
			/>
			<DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-[425px]">
				<DialogHeader>
					<DialogTitle>{t("reviewer.addNew")}</DialogTitle>
					<DialogDescription>{t("reviewer.addDescription")}</DialogDescription>
				</DialogHeader>
				<div className="-mx-6 -my-1 grid min-h-0 gap-4 overflow-y-auto px-6 py-1">
					<div className="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
						<Label htmlFor={reviewerNameId} className="sm:text-right">
							{t("common.name")}
						</Label>
						<Input
							id={reviewerNameId}
							placeholder={t("reviewer.enterName")}
							value={newReviewerName}
							onChange={(e) => setNewReviewerName(e.target.value)}
							onKeyDown={handleKeyDown}
							className="sm:col-span-3"
							autoFocus
						/>
					</div>
					<div className="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
						<Label htmlFor={reviewerEmailId} className="sm:text-right">
							{t("common.email")}
						</Label>
						<Input
							id={reviewerEmailId}
							type="email"
							placeholder={t("reviewer.enterEmail")}
							value={newReviewerEmail}
							onChange={(e) => setNewReviewerEmail(e.target.value)}
							onKeyDown={handleKeyDown}
							className="sm:col-span-3"
						/>
					</div>
					<div className="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
						<Label htmlFor={reviewerChatId} className="sm:text-right">
							{t("reviewer.googleChatUserIdLabel", { default: "Chat User ID" })}
						</Label>
						<Input
							id={reviewerChatId}
							placeholder={t("reviewer.googleChatUserIdPlaceholder", {
								default: "Optional Google Chat user ID",
							})}
							value={googleChatUserId}
							onChange={(e) => setGoogleChatUserId(e.target.value)}
							onKeyDown={handleKeyDown}
							className="sm:col-span-3"
						/>
					</div>
					<div className="col-span-full">
						<PartTimeScheduleFields
							enabled={partTimeEnabled}
							workingDays={workingDays}
							onEnabledChange={setPartTimeEnabled}
							onWorkingDaysChange={setWorkingDays}
						/>
					</div>
					{typicalCount > 0 ? (
						<FieldSet>
							<FieldLegend id={startingCountLegendId} variant="label">
								{t("reviewer.startingCount.legend")}
							</FieldLegend>
							<RadioGroup
								value={startingCount}
								onValueChange={(value) =>
									setStartingCount(value === "zero" ? "zero" : "typical")
								}
								aria-labelledby={startingCountLegendId}
							>
								<Field orientation="horizontal">
									<RadioGroupItem value="typical" />
									<FieldContent>
										<FieldLabel className="cursor-pointer flex-wrap items-center tabular-nums">
											{t("reviewer.startingCount.typical", {
												count: typicalCount,
											})}
											<Badge variant="secondary">
												{t("reviewer.startingCount.recommended")}
											</Badge>
										</FieldLabel>
										<FieldDescription>
											{t("reviewer.startingCount.typicalHint")}
										</FieldDescription>
									</FieldContent>
								</Field>
								<Field orientation="horizontal">
									<RadioGroupItem value="zero" />
									<FieldContent>
										<FieldLabel className="cursor-pointer">
											{t("reviewer.startingCount.zero")}
										</FieldLabel>
										<FieldDescription>
											{t(
												partTimeEnabled
													? "reviewer.startingCount.zeroPartTimeHint"
													: "reviewer.startingCount.zeroHint",
											)}
										</FieldDescription>
									</FieldContent>
								</Field>
							</RadioGroup>
						</FieldSet>
					) : null}
				</div>
				<DialogFooter>
					<Button
						variant="outline"
						onClick={() => handleOpenChange(false)}
						disabled={isAdding}
					>
						{t("common.cancel")}
					</Button>
					<Button
						onClick={handleAddReviewer}
						disabled={
							!newReviewerName.trim() ||
							!newReviewerEmail.trim() ||
							isAdding ||
							isInvalidPartTimeSelection
						}
					>
						{isAdding ? t("common.adding") : t("pr.addReviewer")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
