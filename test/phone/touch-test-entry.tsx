import { useState } from "react";
import {
  Button,
  RouterProvider,
  Stack,
  Text,
  View,
  createMemoryRouterStore,
  mountNativeApp,
  spring,
  useRouter,
  useRouterState,
  type RouteEntry,
} from "../../packages/welt/src/native/index.js";

function TouchHomeScreen(props: { popCount: number }) {
  const router = useRouter();
  const [droppedPayload, setDroppedPayload] = useState("none");
  const [dragPhase, setDragPhase] = useState("idle");
  const [panState, setPanState] = useState("idle");

  return (
    <View
      testID="touch-home-screen"
      style={{
        flex: 1,
        flexDirection: "column",
        paddingTop: 20,
        paddingRight: 20,
        paddingBottom: 20,
        paddingLeft: 20,
        gap: 18,
        backgroundColor: "systemBackground",
      }}
    >
      <Text
        testID="route-status"
        style={{ fontSize: 16, fontWeight: 600, lineHeight: 22, color: "label" }}
      >
        {`Screen: home | pops: ${props.popCount}`}
      </Text>

      <Button
        testID="push-detail-btn"
        title="Open Detail"
        variant="filled"
        accessibilityLabel="Open Detail"
        onPress={() =>
          router.navigate("/detail", {
            title: "Detail Screen",
          })
        }
        style={{ height: 44 }}
      />

      <View
        testID="drag-arena"
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          height: 110,
        }}
      >
        <View
          testID="drag-card"
          accessibilityLabel="Drag Card"
          draggable
          dragPayload="card-alpha"
          onDrag={(e) => setDragPhase(e.phase)}
          style={{
            width: 130,
            height: 90,
            borderRadius: 12,
            backgroundColor: "systemBlue",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 15, fontWeight: 700, color: "#ffffff" }}>
            Drag Me
          </Text>
        </View>

        <View
          testID="drop-zone"
          accessibilityLabel="Drop Zone"
          droppable
          onDrop={(e) => setDroppedPayload(e.payload)}
          style={{
            width: 150,
            height: 90,
            borderRadius: 12,
            backgroundColor: "secondarySystemBackground",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: 600, color: "label" }}>
            Drop Target
          </Text>
        </View>
      </View>

      <Text
        testID="drop-status"
        style={{ fontSize: 15, fontWeight: 600, lineHeight: 20, color: "label" }}
      >
        {`Dropped: ${droppedPayload}`}
      </Text>

      <Text
        testID="drag-phase-status"
        style={{ fontSize: 13, lineHeight: 18, color: "secondaryLabel" }}
      >
        {`DragPhase: ${dragPhase}`}
      </Text>

      <View
        testID="pan-box"
        accessibilityLabel="Pan Box"
        gestureLink={{
          gesture: "pan",
          axis: "x",
          property: "translateX",
          snapBack: spring({ response: 0.3, damping: 0.8 }),
        }}
        onPan={(e) => {
          if (Math.abs(e.translationX) > 20) {
            setPanState(`moved:${Math.round(e.translationX)}`);
          }
        }}
        style={{
          width: 180,
          height: 64,
          borderRadius: 12,
          backgroundColor: "systemGreen",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: 700, color: "#ffffff" }}>
          Slide Me
        </Text>
      </View>

      <Text
        testID="pan-status"
        style={{ fontSize: 15, fontWeight: 600, lineHeight: 20, color: "label" }}
      >
        {`Pan: ${panState}`}
      </Text>
    </View>
  );
}

function TouchDetailScreen() {
  return (
    <View
      testID="touch-detail-screen"
      style={{
        flex: 1,
        flexDirection: "column",
        padding: 24,
        gap: 16,
        backgroundColor: "systemBackground",
      }}
    >
      <Text
        testID="detail-marker"
        accessibilityLabel="Detail Screen Marker"
        style={{ fontSize: 22, fontWeight: 700, lineHeight: 28, color: "label" }}
      >
        Swipe right from left edge to go back
      </Text>
    </View>
  );
}

function TouchHarnessApp() {
  const state = useRouterState();
  const [popCount, setPopCount] = useState(0);
  const [prevLen, setPrevLen] = useState(state.stack.length);

  if (state.stack.length < prevLen) {
    setPopCount((c) => c + 1);
    setPrevLen(state.stack.length);
  } else if (state.stack.length !== prevLen) {
    setPrevLen(state.stack.length);
  }

  return (
    <Stack
      entries={state.stack}
      renderScreen={(entry: RouteEntry) =>
        entry.pathname === "/detail" ? (
          <TouchDetailScreen />
        ) : (
          <TouchHomeScreen popCount={popCount} />
        )
      }
    />
  );
}

const store = createMemoryRouterStore({
  kind: "stack",
  stack: [
    {
      key: "touch-home",
      pathname: "/",
      params: {},
      search: {},
      title: "Touch Lab",
      headerShown: true,
    },
  ],
  tabs: [],
  activeTab: 0,
  sheets: [],
});

mountNativeApp(
  <RouterProvider store={store}>
    <TouchHarnessApp />
  </RouterProvider>,
);
