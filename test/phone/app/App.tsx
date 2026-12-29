import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  DatePicker,
  Image,
  List,
  Picker,
  Pressable,
  RouterProvider,
  Scroll,
  SheetOutlet,
  Slider,
  Stack,
  Switch,
  Tabs,
  Text,
  TextArea,
  TextField,
  View,
  createMemoryRouterStore,
  registerRefreshComponent,
  useRouter,
  useRouterState,
  type ListItemData,
  type RouteEntry,
  type RouterState,
} from "../../../packages/welt/src/native/index.js";

const CATALOG_ITEMS: readonly ListItemData[] = Array.from({ length: 1000 }, (_, i) => ({
  id: `item-${i + 1}`,
  title: `Item #${i + 1} — Welt Record`,
  subtitle: `Section ${(i % 10) + 1} · Row ${i + 1} of 1000`,
  badge: `#${i + 1}`,
  testID: `catalog-row-${i + 1}`,
}));

const PRIORITY_OPTIONS = ["Low", "Normal", "High"] as const;
const THEME_OPTIONS = ["System", "Compact", "Comfortable"] as const;

function makeSignedInRouterState(): RouterState {
  return {
    kind: "tabs",
    stack: [],
    activeTab: 0,
    sheets: [],
    tabs: [
      {
        id: "catalog",
        title: "Catalog",
        icon: "list.bullet",
        stack: [
          {
            key: "catalog-root",
            pathname: "/catalog",
            params: {},
            search: {},
            title: "Catalog",
            headerShown: true,
          },
        ],
      },
      {
        id: "compose",
        title: "Form",
        icon: "square.and.pencil",
        stack: [
          {
            key: "compose-root",
            pathname: "/form",
            params: {},
            search: {},
            title: "New Entry",
            headerShown: true,
          },
        ],
      },
      {
        id: "settings",
        title: "Settings",
        icon: "gearshape",
        stack: [
          {
            key: "settings-root",
            pathname: "/settings",
            params: {},
            search: {},
            title: "Settings",
            headerShown: true,
          },
        ],
      },
    ],
  };
}

function makeSignedOutRouterState(): RouterState {
  return {
    kind: "stack",
    stack: [
      {
        key: "signin-root",
        pathname: "/sign-in",
        params: {},
        search: {},
        title: "Sign In",
        headerShown: false,
      },
    ],
    tabs: [],
    activeTab: 0,
    sheets: [],
  };
}

const SignInScreen = registerRefreshComponent("SignInScreen", function SignInScreen(props: {
  onSignedIn: (email: string) => void;
}) {
  const [email, setEmail] = useState("alex@welt.dev");
  const [password, setPassword] = useState("demo-pass");
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState(0);

  const submit = (): void => {
    setAttempts((c) => c + 1);
    if (!email.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 4) {
      setError("Password must be at least 4 characters.");
      return;
    }
    setError("");
    props.onSignedIn(email);
  };

  return (
    <View
      testID="signin-screen"
      style={{
        flex: 1,
        flexDirection: "column",
        paddingTop: 24,
        paddingRight: 20,
        paddingBottom: 24,
        paddingLeft: 20,
        gap: 16,
        backgroundColor: "systemBackground",
      }}
    >
      <View
        testID="signin-header"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}
      >
        <Image
          testID="signin-logo"
          source="sf:globe"
          resizeMode="contain"
          style={{ width: 36, height: 36, tintColor: "systemBlue" }}
          accessibilityLabel="Welt logo"
        />
        <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
          <Text
            testID="signin-title"
            accessibilityRole="header"
            style={{ fontSize: 24, fontWeight: 700, lineHeight: 30, color: "label" }}
          >
            Welt Fieldbook
          </Text>
          <Text
            testID="signin-subtitle"
            style={{ fontSize: 14, lineHeight: 20, color: "secondaryLabel" }}
          >
            Sign in to view 1,000 live records
          </Text>
        </View>
      </View>

      <View
        testID="signin-card"
        style={{
          flexDirection: "column",
          gap: 12,
          padding: 16,
          borderRadius: 12,
          backgroundColor: "secondarySystemBackground",
        }}
      >
        <Text testID="email-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
          Email
        </Text>
        <TextField
          testID="email-input"
          value={email}
          placeholder="you@example.com"
          keyboardType="email"
          returnKeyType="next"
          accessibilityLabel="Email address"
          onChangeText={setEmail}
          style={{ height: 44 }}
        />

        <Text testID="password-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
          Password
        </Text>
        <TextField
          testID="password-input"
          value={password}
          placeholder="Password"
          secure
          returnKeyType="go"
          accessibilityLabel="Password"
          onChangeText={setPassword}
          onSubmitEditing={submit}
          style={{ height: 44 }}
        />

        {error.length > 0 ? (
          <Text testID="signin-error" style={{ fontSize: 13, lineHeight: 18, color: "systemRed" }}>
            {error}
          </Text>
        ) : null}

        <Button
          testID="signin-submit"
          title="Sign In"
          variant="filled"
          accessibilityLabel="Sign In"
          onPress={submit}
          style={{ height: 44, marginTop: 4 }}
        />
      </View>

      <Text testID="signin-attempts" style={{ fontSize: 12, lineHeight: 16, color: "tertiaryLabel" }}>
        {`Attempts: ${attempts}`}
      </Text>
    </View>
  );
});

function CatalogScreen(props: { items: readonly ListItemData[] }) {
  const router = useRouter();
  return (
    <View
      testID="catalog-screen"
      style={{
        flex: 1,
        flexDirection: "column",
        backgroundColor: "systemBackground",
      }}
    >
      <View
        testID="catalog-banner"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: 12,
          paddingRight: 16,
          paddingBottom: 12,
          paddingLeft: 16,
          backgroundColor: "secondarySystemBackground",
        }}
      >
        <Text testID="catalog-count" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
          {`${props.items.length} Records`}
        </Text>
        <Button
          testID="catalog-quick-sheet"
          title="Filter"
          variant="tinted"
          onPress={() =>
            router.openSheet({
              pathname: "/sheet/filter",
              params: { scope: "catalog" },
              search: {},
              title: "Filter Sheet",
            })
          }
          style={{ width: 92, height: 34 }}
        />
      </View>

      <List
        testID="catalog-list"
        items={props.items}
        rowHeight={60}
        onItemPress={(e) => {
          const item = props.items[e.index];
          router.navigate(`/catalog/${item?.id ?? e.id}`, {
            params: {
              id: item?.id ?? e.id,
              index: String(e.index),
              title: item?.title ?? `Item ${e.index + 1}`,
            },
            title: item?.badge ?? `Item #${e.index + 1}`,
          });
        }}
        style={{ flex: 1 }}
      />
    </View>
  );
}

function DetailScreen(props: { entry: RouteEntry }) {
  const router = useRouter();
  const [starred, setStarred] = useState(false);
  const title = props.entry.params["title"] ?? "Item Detail";
  const id = props.entry.params["id"] ?? "item-1";

  return (
    <Scroll
      testID="detail-scroll"
      style={{ flex: 1, backgroundColor: "systemBackground" }}
    >
      <View
        testID="detail-content"
        style={{
          flexDirection: "column",
          padding: 16,
          gap: 16,
        }}
      >
        <View
          testID="detail-hero"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            padding: 16,
            borderRadius: 12,
            backgroundColor: "secondarySystemBackground",
          }}
        >
          <Image
            testID="detail-icon"
            source="sf:doc.text.fill"
            resizeMode="contain"
            style={{ width: 40, height: 40, tintColor: "systemBlue" }}
            accessibilityLabel="Document icon"
          />
          <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
            <Text testID="detail-title" accessibilityRole="header" style={{ fontSize: 18, fontWeight: 700, lineHeight: 24, color: "label" }}>
              {title}
            </Text>
            <Text testID="detail-id" style={{ fontSize: 13, lineHeight: 18, color: "secondaryLabel" }}>
              {`ID: ${id}`}
            </Text>
          </View>
        </View>

        <Text
          testID="detail-body"
          selectable
          style={{ fontSize: 15, lineHeight: 22, color: "label" }}
        >
          {"Selectable nested note: "}
          <Text style={{ fontWeight: 700, color: "systemBlue" }}>{id}</Text>
          {" synced live with native UIKit navigation."}
        </Text>

        <Pressable
          testID="detail-star-row"
          accessibilityRole="button"
          accessibilityLabel={starred ? "Remove bookmark" : "Bookmark item"}
          onPress={() => setStarred((s) => !s)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            padding: 14,
            borderRadius: 10,
            backgroundColor: "secondarySystemBackground",
          }}
        >
          <Text testID="detail-star-label" style={{ fontSize: 15, lineHeight: 20, color: "label" }}>
            {starred ? "Bookmarked" : "Tap to Bookmark"}
          </Text>
          <Text testID="detail-star-state" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "systemBlue" }}>
            {starred ? "Saved" : "Save"}
          </Text>
        </Pressable>

        <View testID="detail-actions" style={{ flexDirection: "row", gap: 12 }}>
          <Button
            testID="detail-open-sheet"
            title="Inspect Sheet"
            variant="filled"
            onPress={() =>
              router.openSheet({
                pathname: "/sheet/inspect",
                params: { id, title },
                search: {},
                title: "Inspect",
              })
            }
            style={{ flex: 1, height: 44 }}
          />
          <Button
            testID="detail-back"
            title="Back"
            variant="gray"
            onPress={() => router.back()}
            style={{ width: 96, height: 44 }}
          />
        </View>
      </View>
    </Scroll>
  );
}

function FormScreen(props: { onAddItem: (title: string, note: string, priority: string) => void }) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [priorityIdx, setPriorityIdx] = useState(1);
  const [dueDate, setDueDate] = useState(1767000000000);
  const [estimate, setEstimate] = useState(40);
  const [urgent, setUrgent] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [savedBanner, setSavedBanner] = useState("");

  return (
    <Scroll testID="form-scroll" style={{ flex: 1, backgroundColor: "systemBackground" }}>
      <View testID="form-content" style={{ flexDirection: "column", padding: 16, gap: 14 }}>
        <Text testID="form-heading" accessibilityRole="header" style={{ fontSize: 20, fontWeight: 700, lineHeight: 26, color: "label" }}>
          Create Record
        </Text>

        <TextField
          testID="form-title-input"
          value={title}
          placeholder="Record title"
          accessibilityLabel="Record title"
          onChangeText={setTitle}
          style={{ height: 44 }}
        />

        <TextArea
          testID="form-note-input"
          value={note}
          placeholder="Notes..."
          accessibilityLabel="Record notes"
          onChangeText={setNote}
          style={{ height: 96 }}
        />

        <View testID="form-priority-group" style={{ flexDirection: "column", gap: 6 }}>
          <Text testID="form-priority-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
            Priority
          </Text>
          <Picker
            testID="form-priority-picker"
            options={PRIORITY_OPTIONS}
            selectedIndex={priorityIdx}
            pickerStyle="segmented"
            onChange={(e) => setPriorityIdx(e.index)}
            style={{ height: 34 }}
          />
        </View>

        <View
          testID="form-date-row"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text testID="form-date-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
            Due Date
          </Text>
          <DatePicker
            testID="form-date-picker"
            value={dueDate}
            mode="date"
            onValueChange={setDueDate}
            style={{ width: 140, height: 36 }}
          />
        </View>

        <View testID="form-slider-group" style={{ flexDirection: "column", gap: 6 }}>
          <Text testID="form-slider-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
            {`Progress Estimate: ${Math.round(estimate)}%`}
          </Text>
          <Slider
            testID="form-estimate-slider"
            value={estimate}
            min={0}
            max={100}
            step={5}
            onValueChange={setEstimate}
            style={{ height: 34 }}
          />
        </View>

        <View
          testID="form-switch-row"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 6,
            paddingBottom: 6,
          }}
        >
          <Text testID="form-urgent-label" style={{ fontSize: 15, lineHeight: 20, color: "label" }}>
            Flag as Urgent
          </Text>
          <Switch
            testID="form-urgent-switch"
            value={urgent}
            accessibilityLabel="Flag as urgent"
            onValueChange={setUrgent}
            style={{ width: 51, height: 31 }}
          />
        </View>

        <Button
          testID="form-save-button"
          title="Save Entry"
          variant="filled"
          onPress={() => setAlertOpen(true)}
          style={{ height: 44 }}
        />

        {savedBanner.length > 0 ? (
          <Text testID="form-saved-banner" style={{ fontSize: 14, lineHeight: 20, color: "systemGreen" }}>
            {savedBanner}
          </Text>
        ) : null}

        <Alert
          testID="form-confirm-alert"
          open={alertOpen}
          title="Save Entry?"
          message={title ? `Add "${title}" to the catalog?` : "Add untitled entry to the catalog?"}
          actions={[
            { title: "Cancel", style: "cancel" },
            { title: "Save", style: "default" },
          ]}
          onAction={(e) => {
            if (e.title === "Save") {
              const name = title.trim() || "Untitled Record";
              props.onAddItem(name, note, PRIORITY_OPTIONS[priorityIdx] ?? "Normal");
              setSavedBanner(`Saved "${name}"`);
              setTitle("");
              setNote("");
            }
            setAlertOpen(false);
          }}
          onDismiss={() => setAlertOpen(false)}
        />
      </View>
    </Scroll>
  );
}

function SettingsScreen(props: { userEmail: string; onSignOut: () => void }) {
  const [notifications, setNotifications] = useState(true);
  const [offlineSync, setOfflineSync] = useState(true);
  const [densityIdx, setDensityIdx] = useState(0);
  const [cacheMb, setCacheMb] = useState(64);
  const [signOutAlert, setSignOutAlert] = useState(false);

  return (
    <Scroll testID="settings-scroll" style={{ flex: 1, backgroundColor: "systemBackground" }}>
      <View testID="settings-content" style={{ flexDirection: "column", padding: 16, gap: 16 }}>
        <View
          testID="settings-account-card"
          style={{
            flexDirection: "column",
            gap: 4,
            padding: 16,
            borderRadius: 12,
            backgroundColor: "secondarySystemBackground",
          }}
        >
          <Text testID="settings-account-heading" style={{ fontSize: 13, fontWeight: 600, lineHeight: 18, color: "secondaryLabel" }}>
            SIGNED IN AS
          </Text>
          <Text testID="settings-account-email" style={{ fontSize: 16, fontWeight: 600, lineHeight: 22, color: "label" }}>
            {props.userEmail}
          </Text>
        </View>

        <View
          testID="settings-notif-row"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text testID="settings-notif-label" style={{ fontSize: 15, lineHeight: 20, color: "label" }}>
            Push Notifications
          </Text>
          <Switch
            testID="settings-notif-switch"
            value={notifications}
            accessibilityLabel="Push Notifications"
            onValueChange={setNotifications}
            style={{ width: 51, height: 31 }}
          />
        </View>

        <View
          testID="settings-sync-row"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text testID="settings-sync-label" style={{ fontSize: 15, lineHeight: 20, color: "label" }}>
            Offline Sync
          </Text>
          <Switch
            testID="settings-sync-switch"
            value={offlineSync}
            accessibilityLabel="Offline Sync"
            onValueChange={setOfflineSync}
            style={{ width: 51, height: 31 }}
          />
        </View>

        <View testID="settings-density-group" style={{ flexDirection: "column", gap: 6 }}>
          <Text testID="settings-density-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
            Row Density
          </Text>
          <Picker
            testID="settings-density-picker"
            options={THEME_OPTIONS}
            selectedIndex={densityIdx}
            onChange={(e) => setDensityIdx(e.index)}
            style={{ height: 34 }}
          />
        </View>

        <View testID="settings-cache-group" style={{ flexDirection: "column", gap: 6 }}>
          <Text testID="settings-cache-label" style={{ fontSize: 14, fontWeight: 600, lineHeight: 20, color: "label" }}>
            {`Cache Limit: ${Math.round(cacheMb)} MB`}
          </Text>
          <Slider
            testID="settings-cache-slider"
            value={cacheMb}
            min={16}
            max={256}
            step={16}
            onValueChange={setCacheMb}
            style={{ height: 34 }}
          />
        </View>

        <Button
          testID="settings-signout"
          title="Sign Out"
          variant="tinted"
          role="destructive"
          onPress={() => setSignOutAlert(true)}
          style={{ height: 44, marginTop: 8 }}
        />

        <Alert
          testID="settings-signout-alert"
          open={signOutAlert}
          title="Sign Out"
          message="Return to the sign-in screen?"
          actions={[
            { title: "Cancel", style: "cancel" },
            { title: "Sign Out", style: "destructive" },
          ]}
          onAction={(e) => {
            setSignOutAlert(false);
            if (e.title === "Sign Out") props.onSignOut();
          }}
          onDismiss={() => setSignOutAlert(false)}
        />
      </View>
    </Scroll>
  );
}

function ModalSheetBody(props: { entry: RouteEntry }) {
  const router = useRouter();
  const [checked, setChecked] = useState(true);
  return (
    <View
      testID="sheet-body"
      style={{
        flex: 1,
        flexDirection: "column",
        padding: 20,
        gap: 16,
        backgroundColor: "systemBackground",
      }}
    >
      <Text testID="sheet-title" accessibilityRole="header" style={{ fontSize: 20, fontWeight: 700, lineHeight: 26, color: "label" }}>
        {props.entry.title ?? "Modal Sheet"}
      </Text>
      <Text testID="sheet-detail" style={{ fontSize: 15, lineHeight: 22, color: "secondaryLabel" }}>
        {props.entry.params["title"]
          ? `Inspecting ${props.entry.params["title"]}`
          : "Filter and quick options presented in a native modal sheet."}
      </Text>
      <View
        testID="sheet-toggle-row"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text testID="sheet-toggle-label" style={{ fontSize: 15, lineHeight: 20, color: "label" }}>
          Include Archived
        </Text>
        <Switch
          testID="sheet-toggle-switch"
          value={checked}
          onValueChange={setChecked}
          style={{ width: 51, height: 31 }}
        />
      </View>
      <Button
        testID="sheet-done-button"
        title="Done"
        variant="filled"
        onPress={() => router.dismissSheet(props.entry.key)}
        style={{ height: 44 }}
      />
    </View>
  );
}

function AppShell(props: { initialSignedIn?: boolean }) {
  const router = useRouter();
  const state = useRouterState();
  const [userEmail, setUserEmail] = useState("alex@welt.dev");
  const [items, setItems] = useState<readonly ListItemData[]>(CATALOG_ITEMS);

  const handleSignedIn = (email: string): void => {
    setUserEmail(email);
    router.setRootMode(makeSignedInRouterState());
  };

  const handleSignOut = (): void => {
    router.setRootMode(makeSignedOutRouterState());
  };

  const handleAddItem = (title: string, note: string, priority: string): void => {
    const nextIdx = items.length + 1;
    const added: ListItemData = {
      id: `item-${nextIdx}`,
      title,
      subtitle: `${priority} · ${note || "Custom entry"}`,
      badge: "NEW",
      testID: `catalog-row-${nextIdx}`,
    };
    setItems((prev) => [added, ...prev]);
  };

  const renderScreen = (entry: RouteEntry) => {
    if (entry.pathname === "/sign-in") {
      return <SignInScreen onSignedIn={handleSignedIn} />;
    }
    if (entry.pathname === "/catalog") {
      return <CatalogScreen items={items} />;
    }
    if (entry.pathname.startsWith("/catalog/")) {
      return <DetailScreen entry={entry} />;
    }
    if (entry.pathname === "/form") {
      return <FormScreen onAddItem={handleAddItem} />;
    }
    if (entry.pathname === "/settings") {
      return <SettingsScreen userEmail={userEmail} onSignOut={handleSignOut} />;
    }
    return <CatalogScreen items={items} />;
  };

  return (
    <>
      {state.kind === "tabs" ? (
        <Tabs
          tabs={state.tabs}
          activeTab={state.activeTab}
          renderScreen={(entry) => renderScreen(entry)}
        />
      ) : (
        <Stack
          entries={state.stack}
          renderScreen={(entry) => renderScreen(entry)}
        />
      )}
      <SheetOutlet
        sheets={state.sheets}
        renderSheet={(entry) => <ModalSheetBody entry={entry} />}
      />
    </>
  );
}

export function WeltPhoneApp(props: { initialSignedIn?: boolean }) {
  const store = useMemo(
    () =>
      createMemoryRouterStore(
        props.initialSignedIn ? makeSignedInRouterState() : makeSignedOutRouterState(),
      ),
    [props.initialSignedIn],
  );
  return (
    <RouterProvider store={store}>
      <AppShell initialSignedIn={props.initialSignedIn} />
    </RouterProvider>
  );
}
