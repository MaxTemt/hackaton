import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { colors } from '../theme';
import { RootStackParamList, TabParamList } from './types';
import HomeScreen from '../screens/HomeScreen';
import PaymentsScreen from '../screens/PaymentsScreen';
import DocumentsScreen from '../screens/DocumentsScreen';
import AssistantScreen from '../screens/AssistantScreen';
import ProfileScreen from '../screens/ProfileScreen';
import ForecastScreen from '../screens/ForecastScreen';
import ActionLogScreen from '../screens/ActionLogScreen';
import CounterpartiesScreen from '../screens/CounterpartiesScreen';
import DocumentDetailScreen from '../screens/DocumentDetailScreen';
import SourcesScreen from '../screens/SourcesScreen';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const ICONS: Record<keyof TabParamList, [IconName, IconName]> = {
  Home: ['home-outline', 'home'],
  Payments: ['swap-horizontal-outline', 'swap-horizontal'],
  Documents: ['document-text-outline', 'document-text'],
  Assistant: ['sparkles-outline', 'sparkles'],
  Profile: ['person-outline', 'person'],
};
const LABELS: Record<keyof TabParamList, string> = {
  Home: 'Главная',
  Payments: 'Платежи',
  Documents: 'Документы',
  Assistant: 'Помощник',
  Profile: 'Профиль',
};

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabel: LABELS[route.name],
        tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
        tabBarStyle: styles.tabBar,
        tabBarIcon: ({ focused, color, size }) => (
          <Ionicons name={ICONS[route.name][focused ? 1 : 0]} size={size} color={color} />
        ),
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Payments" component={PaymentsScreen} />
      <Tab.Screen name="Documents" component={DocumentsScreen} />
      <Tab.Screen name="Assistant" component={AssistantScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="Tabs" component={Tabs} />
      <Stack.Screen name="Forecast" component={ForecastScreen} />
      <Stack.Screen name="ActionLog" component={ActionLogScreen} />
      <Stack.Screen name="Counterparties" component={CounterpartiesScreen} />
      <Stack.Screen name="DocumentDetail" component={DocumentDetailScreen} />
      <Stack.Screen
        name="Sources"
        component={SourcesScreen}
        options={{ presentation: 'modal', ...(Platform.OS === 'android' ? { animation: 'slide_from_bottom' as const } : {}) }}
      />
    </Stack.Navigator>
  );
}

const styles = StyleSheet.create({
  tabBar: { backgroundColor: colors.white, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 4 },
});
