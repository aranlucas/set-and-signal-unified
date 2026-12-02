import { CloudAccountPanel } from "./cloud-account-panel";
import { countMyPlates, stepPlatePair } from "../data/actions";
import { count } from "../domain/format";
import { PLATE_SIZES } from "../domain/plates";
import { useAppState } from "../data/store";
import { version } from "../../package.json";
import { useState } from "react";
import { useWindowDimensions } from "react-native";
import {
  Column,
  ListItem,
  FlowRow,
  FilledTonalButton,
  Row,
  Switch,
  Text,
  TextButton,
  ModalBottomSheet,
  useMaterialColors,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  defaultMinSize,
  semantics,
  fillMaxWidth,
  paddingAll,
  toggleable,
  verticalScroll,
  weight,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Action,
  Caption,
  Choices,
  Divider,
  Heading,
  ListGroup,
  Page,
  Panel,
  SectionTitle,
} from "../components/ui";
import { LIFTS, NAMES, formatWeight, type Lift, type Settings, type Unit } from "../domain/workout";

type Group = "account" | "plates" | "equipment" | "progression" | "rest" | "appearance" | "data";

const titles: Record<Group, string> = {
  account: "Account & Garmin",
  equipment: "Weights & equipment",
  plates: "Plates",
  progression: "Progression",
  rest: "Rest & focus",
  appearance: "Appearance",
  data: "Backup & export",
};

interface SettingsScreenProps {
  onSettings: (settings: Partial<Settings>) => void;
  onUnit: (unit: Unit) => void;
  onWeight: (lift: Lift) => void;
  onBar: () => void;
  onAlerts: (enabled: boolean) => void;
  onExport: (format: "json" | "csv" | "share") => void;
  onImport: () => void;
  onDone: () => void;
}

interface SettingRow {
  group: Group;
  detail: string;
  value: string;
}

interface SettingSwitchProps {
  label: string;
  detail: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

export function SettingsScreen(props: SettingsScreenProps) {
  const settings = useAppState((s) => s.settings);
  const onboarded = useAppState((s) => s.onboarded);
  const [group, setGroup] = useState<Group | null>(null);
  const c = useMaterialColors();
  const historyCount = useAppState((s) => s.history.length);

  const rows: SettingRow[] = [
    { group: "account", detail: "Sync with web and train on your watch", value: "Open" },
    {
      group: "equipment",
      detail: "Starting loads, increments, barbell",
      value: settings.unit,
    },
    {
      group: "progression",
      detail: "Automatic increases & deloads",
      value: settings.autoProgress ? "On" : "Manual",
    },
    {
      group: "rest",
      detail: "Timers, notifications & haptics",
      value: `${time(settings.restSeconds)} / ${time(settings.failedRestSeconds)}`,
    },
    {
      group: "appearance",
      detail: "Light, dark or system",
      value: settings.theme === "system" ? "System" : settings.theme === "light" ? "Light" : "Dark",
    },
    {
      group: "data",
      detail: "Back up, restore or export",
      value: count(historyCount, "workout"),
    },
  ];

  return (
    <>
      <Page>
        {!onboarded ? (
          <Panel>
            <Heading>Before your first workout</Heading>
            <Caption>Pick your unit and starting weights.</Caption>
          </Panel>
        ) : null}
        <ListGroup>
          {rows.map((row, i) => (
            <Column key={row.group}>
              {i ? <Divider /> : null}
              <ListItem
                colors={{ containerColor: c.surfaceContainerLow }}
                modifiers={[clickable(() => setGroup(row.group))]}
              >
                <ListItem.HeadlineContent>
                  <Text style={{ typography: "titleMedium", fontWeight: "600" }}>
                    {titles[row.group]}
                  </Text>
                </ListItem.HeadlineContent>
                <ListItem.SupportingContent>
                  <Text>{row.detail}</Text>
                </ListItem.SupportingContent>
                <ListItem.TrailingContent>
                  <Text color={c.primary} style={{ typography: "labelLarge" }}>
                    {row.value}
                  </Text>
                </ListItem.TrailingContent>
              </ListItem>
            </Column>
          ))}
        </ListGroup>
        {!onboarded ? <Action onPress={props.onDone}>Save & start</Action> : null}
        <Caption>Set &amp; Signal {version} · Fivefold 5×5</Caption>
      </Page>
      {group ? (
        <ModalBottomSheet onDismissRequest={() => setGroup(null)} skipPartiallyExpanded>
          <Column
            modifiers={[fillMaxWidth(), paddingAll(group === "plates" ? 16 : 24), verticalScroll()]}
            verticalArrangement={{ spacedBy: 16 }}
          >
            <Heading>{titles[group]}</Heading>
            {renderSettingsDetails({ group, setGroup, settings, actions: props })}
            <Action onPress={() => setGroup(null)} subtle>
              Done
            </Action>
          </Column>
        </ModalBottomSheet>
      ) : null}
    </>
  );
}

function SettingSwitch({ label, detail, value, onChange }: SettingSwitchProps) {
  // Material pattern: the whole row is one switch target for touch and TalkBack.
  return (
    <Row
      modifiers={[
        fillMaxWidth(),
        defaultMinSize({ minHeight: 48 }),
        toggleable(value, () => onChange(!value), { role: "switch" }),
      ]}
      horizontalArrangement={{ spacedBy: 12 }}
      verticalAlignment="center"
    >
      <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 4 }}>
        <SectionTitle>{label}</SectionTitle>
        <Caption>{detail}</Caption>
      </Column>
      <Switch value={value} />
    </Row>
  );
}

const time = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function PlatesEditor() {
  const plates = useAppState((s) => s.settings.plates);
  const unit = useAppState((s) => s.settings.unit);
  const { fontScale } = useWindowDimensions();
  // Reserve room for "20 pairs" so every row's buttons share the same columns.
  const countWidth = 72 * Math.max(1, fontScale);

  return (
    <>
      <SettingSwitch
        label="Count my plates"
        detail={plates === null ? "Standard gym" : "Use the pairs you have."}
        value={plates !== null}
        onChange={countMyPlates}
      />
      {plates !== null
        ? PLATE_SIZES[unit].map((size, index) => (
            <FlowRow
              key={size}
              modifiers={[fillMaxWidth()]}
              horizontalArrangement="spaceBetween"
              verticalArrangement={{ spacedBy: 8 }}
            >
              <Column
                modifiers={[defaultMinSize({ minWidth: 80, minHeight: 48 })]}
                verticalArrangement="center"
              >
                <Text>
                  {formatWeight(size)} {unit}
                </Text>
              </Column>
              <Row horizontalArrangement={{ spacedBy: 8 }} verticalAlignment="center">
                <FilledTonalButton
                  enabled={plates[unit][index] > 0}
                  onClick={() => stepPlatePair(unit, index, -1)}
                  contentPadding={{ start: 0, end: 0, top: 0, bottom: 0 }}
                  modifiers={[
                    defaultMinSize({ minWidth: 48, minHeight: 48 }),
                    semantics({
                      contentDescription: `Remove a pair of ${formatWeight(size)} ${unit} plates`,
                    }),
                  ]}
                >
                  <Text>−</Text>
                </FilledTonalButton>
                <Column
                  modifiers={[width(countWidth), defaultMinSize({ minHeight: 48 })]}
                  verticalArrangement="center"
                  horizontalAlignment="center"
                >
                  <Text>{count(plates[unit][index], "pair")}</Text>
                </Column>
                <FilledTonalButton
                  enabled={plates[unit][index] < 20}
                  onClick={() => stepPlatePair(unit, index, 1)}
                  contentPadding={{ start: 0, end: 0, top: 0, bottom: 0 }}
                  modifiers={[
                    defaultMinSize({ minWidth: 48, minHeight: 48 }),
                    semantics({
                      contentDescription: `Add a pair of ${formatWeight(size)} ${unit} plates`,
                    }),
                  ]}
                >
                  <Text>+</Text>
                </FilledTonalButton>
              </Row>
            </FlowRow>
          ))
        : null}
      <Caption>One pair is one plate per side.</Caption>
    </>
  );
}

interface EquipmentSettingsProps {
  settings: Settings;
  onUnit: (unit: Unit) => void;
  setGroup: (value: Group | null) => void;
  onBar: () => void;
  openWeight: (lift: Lift) => void;
}

function EquipmentSettings({
  settings,
  onUnit,
  setGroup,
  onBar,
  openWeight,
}: EquipmentSettingsProps) {
  const active = useAppState((state) => state.active !== null);
  const plans = useAppState((state) => state.plans);

  return (
    <>
      <SectionTitle>Units</SectionTitle>
      <Choices
        values={[
          { value: "lb", label: "Pounds" },
          { value: "kg", label: "Kilograms" },
        ]}
        value={settings.unit}
        onChange={onUnit}
      />
      <Caption>
        {active
          ? "Finish your workout to change units."
          : "Planned weights are converted and rounded."}
      </Caption>
      <Row
        modifiers={[fillMaxWidth()]}
        horizontalArrangement="spaceBetween"
        verticalAlignment="center"
      >
        <Text>Barbell weight</Text>
        <TextButton
          onClick={() => {
            setGroup(null);
            onBar();
          }}
        >
          <Text style={{ typography: "titleMedium", fontWeight: "600" }}>
            {formatWeight(settings.bar)} {settings.unit}
          </Text>
        </TextButton>
      </Row>
      <ListItem modifiers={[clickable(() => setGroup("plates"))]}>
        <ListItem.HeadlineContent>
          <Text>Plates</Text>
        </ListItem.HeadlineContent>
        <ListItem.SupportingContent>
          <Text>
            {settings.plates === null
              ? "Standard gym"
              : `My plates · ${count(settings.plates[settings.unit].filter((n) => n > 0).length, "size")}`}
          </Text>
        </ListItem.SupportingContent>
      </ListItem>
      <Divider />
      {LIFTS.map((lift) => (
        <Row
          key={lift}
          modifiers={[fillMaxWidth()]}
          horizontalArrangement="spaceBetween"
          verticalAlignment="center"
        >
          <Column modifiers={[weight(1)]}>
            <SectionTitle>{NAMES[lift]}</SectionTitle>
            <Caption>
              Increase {formatWeight(plans[lift].increment)} {settings.unit}
            </Caption>
          </Column>
          <TextButton onClick={() => openWeight(lift)}>
            <Text style={{ typography: "titleMedium", fontWeight: "600" }}>
              {formatWeight(plans[lift].weight)} {settings.unit}
            </Text>
          </TextButton>
        </Row>
      ))}
      <Caption>Weights include the bar.</Caption>
    </>
  );
}

interface BackupActionsProps {
  setGroup: (value: Group | null) => void;
  onExport: (format: "json" | "csv" | "share") => void;
  onImport: () => void;
}

function BackupActions({ setGroup, onExport, onImport }: BackupActionsProps) {
  return (
    <>
      <Caption>Backups include everything. CSV is for spreadsheets.</Caption>
      <Action
        onPress={() => {
          setGroup(null);
          onExport("json");
        }}
        secondary
      >
        Export backup
      </Action>
      <Action
        onPress={() => {
          setGroup(null);
          onImport();
        }}
        secondary
      >
        Restore backup
      </Action>
      <Action
        onPress={() => {
          setGroup(null);
          onExport("csv");
        }}
        subtle
      >
        Export CSV
      </Action>
      <Action
        onPress={() => {
          setGroup(null);
          onExport("share");
        }}
        subtle
      >
        Share backup
      </Action>
    </>
  );
}

interface RestSettingsProps {
  settings: Settings;
  onSettings: (settings: Partial<Settings>) => void;
  onAlerts: (enabled: boolean) => void;
}

function RestSettings({ settings, onSettings, onAlerts }: RestSettingsProps) {
  return (
    <>
      <SectionTitle>After a successful set</SectionTitle>
      <Choices
        values={[
          { value: 90, label: "1:30" },
          { value: 180, label: "3:00" },
          { value: 300, label: "5:00" },
        ]}
        value={settings.restSeconds}
        onChange={(v) => onSettings({ restSeconds: v })}
      />
      <SectionTitle>After a missed rep</SectionTitle>
      <Choices
        values={[
          { value: 180, label: "3:00" },
          { value: 300, label: "5:00" },
          { value: 600, label: "10:00" },
        ]}
        value={settings.failedRestSeconds}
        onChange={(v) => onSettings({ failedRestSeconds: v })}
      />
      <Divider />
      <SettingSwitch
        label="Workout notifications"
        detail="Alert when rest ends, even with the screen off."
        value={settings.restAlerts}
        onChange={onAlerts}
      />
      <SettingSwitch
        label="Haptic feedback"
        detail="Vibrate when you log a set."
        value={settings.haptics}
        onChange={(v) => onSettings({ haptics: v })}
      />
      <SettingSwitch
        label="Keep screen awake"
        detail="During workouts."
        value={settings.keepAwake}
        onChange={(v) => onSettings({ keepAwake: v })}
      />
    </>
  );
}

interface SettingsDetailsProps {
  group: Group;
  setGroup: (group: Group | null) => void;
  settings: Settings;
  actions: SettingsScreenProps;
}

function renderSettingsDetails({ group, setGroup, settings, actions }: SettingsDetailsProps) {
  switch (group) {
    case "account":
      return <CloudAccountPanel />;
    case "equipment":
      return (
        <EquipmentSettings
          settings={settings}
          onUnit={actions.onUnit}

          setGroup={setGroup}
          onBar={actions.onBar}
          openWeight={(lift) => {
            setGroup(null);
            actions.onWeight(lift);
          }}
        />
      );
    case "plates":
      return <PlatesEditor />;
    case "progression":
      return (
        <>
          <SettingSwitch
            label="Automatic increases"
            detail="Add weight after you complete every rep."
            value={settings.autoProgress}
            onChange={(v) => actions.onSettings({ autoProgress: v })}
          />
          <Divider />
          <SettingSwitch
            label="Deload after 3 misses"
            detail="Lower the weight 10% after 3 missed sessions."
            value={settings.autoDeload}
            onChange={(v) => actions.onSettings({ autoDeload: v })}
          />
        </>
      );
    case "rest":
      return (
        <RestSettings
          settings={settings}
          onSettings={actions.onSettings}
          onAlerts={actions.onAlerts}
        />
      );
    case "appearance":
      return (
        <Choices
          values={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          value={settings.theme}
          onChange={(v) => actions.onSettings({ theme: v })}
        />
      );
    case "data":
      return (
        <BackupActions
          setGroup={setGroup}
          onExport={actions.onExport}
          onImport={actions.onImport}
        />
      );
  }
}
