// One wording for the robotics hub's state, shared by the top bar and the console.
export function hubStatusLabel({ hubState, remoteHubHost, isRemoteHubGuestMode, remoteHubTakenByOther }) {
  const hostName = remoteHubHost?.userName || "the host";
  if (isRemoteHubGuestMode) return `Using ${hostName}'s hub`;
  if (hubState?.connected) return `${hubState.deviceName || "Hub"} connected`;
  if (remoteHubTakenByOther) return `${hostName} is hosting the hub`;
  return "No hub connected";
}
