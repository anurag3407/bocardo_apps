import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { NativeTabs } from 'expo-router/native-tabs';
import { useTabBarStyle } from '@/ui';

export default function TabsLayout() {
  const tabBar = useTabBarStyle();
  return (
    <NativeTabs {...tabBar}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Duty</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="scooter"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="two-wheeler" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="earnings">
        <NativeTabs.Trigger.Label>Earnings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="indianrupeesign.circle"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="payments" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="history">
        <NativeTabs.Trigger.Label>Trips</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="clock.arrow.circlepath"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="history" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="person.crop.circle"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="person" />}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
