cmake_minimum_required(VERSION 3.21)
option(HOME_DEVICE "Build the Crux Garden OS session" OFF)
option(HOME_TV_ECHO "Use the system SpeexDSP library for TV calls" OFF)
set(HOME_BUILD 0 CACHE STRING "Desktop preview build number")
if(NOT HOME_BUILD MATCHES "^(0|[1-9][0-9]*)$")
  message(FATAL_ERROR "Invalid Home build number")
endif()
# Match the minimum of the bundled universal Qt SDK. CMake would otherwise
# adopt the build machine's OS version when enabling the compiler.
if(CMAKE_HOST_APPLE AND NOT DEFINED ENV{MACOSX_DEPLOYMENT_TARGET})
  set(CMAKE_OSX_DEPLOYMENT_TARGET "12.0" CACHE STRING "Oldest macOS target for Home")
endif()
project(CruxGardenHome VERSION 0.1.${HOME_BUILD} LANGUAGES CXX)
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/VERSION" "${PROJECT_VERSION}\n")
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(KIT "" CACHE PATH "Unpacked Home source kit")
if(NOT EXISTS "${KIT}/tv/Home.qml" OR NOT EXISTS "${KIT}/weather.json")
  message(FATAL_ERROR "Run apps/home-desktop/source-kit and set KIT to its src directory")
endif()
find_package(Qt6 6.8 REQUIRED COMPONENTS Quick QuickControls2 Multimedia OpenGL ShaderTools)
qt_standard_project_setup()
set(BUILD_TESTING OFF CACHE BOOL "Skip the unrelated Plasma lab")
add_subdirectory("${KIT}/plasma-src/plasma-native" plasma EXCLUDE_FROM_ALL)
qt_add_executable(crux-home WIN32 MACOSX_BUNDLE main.cpp FrameStats.h)
target_include_directories(crux-home PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
target_compile_definitions(crux-home PRIVATE HOME_VERSION="${PROJECT_VERSION}")
target_link_libraries(crux-home PRIVATE Qt6::Quick Qt6::QuickControls2 Qt6::Multimedia)
add_dependencies(crux-home plasmanative)
if(APPLE OR CMAKE_SYSTEM_NAME STREQUAL "Linux")
  add_executable(home-pdf-check EXCLUDE_FROM_ALL tests/PdfPageCheck.cpp)
  target_link_libraries(home-pdf-check PRIVATE Qt6::Gui)
  if(APPLE)
    target_link_libraries(home-pdf-check PRIVATE "-framework CoreFoundation" "-framework CoreGraphics" "-framework ImageIO")
  endif()
endif()
if(HOME_DEVICE)
  target_compile_definitions(crux-home PRIVATE HOME_DEVICE=1)
  target_sources(crux-home PRIVATE "${KIT}/os/poc/OsControls.h")
  target_include_directories(crux-home PRIVATE "${KIT}/os/poc")
  qt_add_resources(crux-home device PREFIX "/" BASE "${KIT}/os/poc" FILES
    "${KIT}/os/poc/OsPanel.qml" "${KIT}/os/poc/WifiPanel.qml"
    "${KIT}/os/poc/BluetoothPanel.qml")
endif()
set(scene "${CMAKE_CURRENT_BINARY_DIR}/scene")
file(MAKE_DIRECTORY "${scene}")
configure_file("${CMAKE_CURRENT_SOURCE_DIR}/ControlFrost.qml" "${scene}/ControlFrost.qml" COPYONLY)
configure_file("${CMAKE_CURRENT_SOURCE_DIR}/navigation/RouteMotion.qml" "${scene}/RouteMotion.qml" COPYONLY)
configure_file("${CMAKE_CURRENT_SOURCE_DIR}/navigation/RouteLoader.qml" "${scene}/RouteLoader.qml" COPYONLY)
configure_file("${CMAKE_CURRENT_SOURCE_DIR}/navigation/RouteTransition.qml" "${scene}/RouteTransition.qml" COPYONLY)
foreach(asset IN ITEMS Home.qml Orb.qml Presence.qml Gestures.qml Gimbal.js Palettes.js
                       persona.json mark.png gyro.frag silver.frag)
  configure_file("${KIT}/tv/${asset}" "${scene}/${asset}" COPYONLY)
endforeach()
set(HOME_LOCAL_API "" CACHE PATH "Development only: packaged local API directory")
if(HOME_LOCAL_API)
  if(NOT EXISTS "${HOME_LOCAL_API}/provenance.json")
    message(FATAL_ERROR "Build the local API package first")
  endif()
  find_package(Qt6 REQUIRED COMPONENTS Test)
  target_link_libraries(crux-home PRIVATE Qt6::Test)
  find_program(HOME_NODE node REQUIRED)
  find_package(Git REQUIRED)
  target_compile_definitions(crux-home PRIVATE HOME_NAVIGATION=1
    HOME_HOST="${CMAKE_CURRENT_SOURCE_DIR}/navigation/host.cjs"
    HOME_NODE="${HOME_NODE}" HOME_API="${HOME_LOCAL_API}")
endif()
if(HOME_LOCAL_API OR EXISTS "${KIT}/runtime/home.cjs")
  find_package(Git REQUIRED)
  target_sources(crux-home PRIVATE navigation/GardenNavigation.h)
  set(navPatch "${CMAKE_CURRENT_SOURCE_DIR}/navigation/scene.patch")
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${navPatch}")
  execute_process(COMMAND "${GIT_EXECUTABLE}" apply --no-index --whitespace=error "${navPatch}"
    WORKING_DIRECTORY "${scene}" COMMAND_ERROR_IS_FATAL ANY)
endif()
# Apply scaling to the scene, preserving the TV session's original coordinate system.
file(READ "${scene}/Home.qml" original)
string(REPLACE "anchors.centerIn: parent\n        clip: true"
  "anchors.centerIn: parent\n        scale: Math.min(win.width/width,win.height/height)\n        clip: true"
  adjusted "${original}")
if(adjusted STREQUAL original)
  message(FATAL_ERROR "Check the Home scene's scaling contract")
endif()
file(WRITE "${scene}/Home.qml" "${adjusted}")
configure_file("${KIT}/apps/home-desktop/Garden.qml" "${scene}/Garden.qml" COPYONLY)
configure_file("${KIT}/apps/home-desktop/garden.frag" "${scene}/garden.frag" COPYONLY)
foreach(weather IN ITEMS understory.wav storm.wav weather.json)
  configure_file("${KIT}/${weather}" "${scene}/${weather}" COPYONLY)
endforeach()
option(HOME_GARDEN_VIEW "Build the standalone Garden View experiment" OFF)
if(EXISTS "${KIT}/runtime/home.cjs")
  set(HOME_SERVICE ON)
  configure_file("${CMAKE_CURRENT_SOURCE_DIR}/garden-view/Household.qml" "${scene}/Household.qml" COPYONLY)
  configure_file("${CMAKE_CURRENT_SOURCE_DIR}/garden-view/QuickStart.qml" "${scene}/QuickStart.qml" COPYONLY)
  target_sources(crux-home PRIVATE garden-view/AppHandoff.h garden-view/KiwixSearch.h tests/BrowserCapture.h)
  configure_file("${CMAKE_CURRENT_SOURCE_DIR}/garden-view/VisitLink.qml" "${scene}/VisitLink.qml" COPYONLY)
  configure_file("${CMAKE_CURRENT_SOURCE_DIR}/garden-view/VisitDisplay.qml" "${scene}/VisitDisplay.qml" COPYONLY)
  configure_file("${CMAKE_CURRENT_SOURCE_DIR}/garden-view/CompanionPanel.qml" "${scene}/CompanionPanel.qml" COPYONLY)
  find_package(Qt6 REQUIRED COMPONENTS Network)
  target_link_libraries(crux-home PRIVATE Qt6::Network)
  set(HOME_GARDEN_VIEW ON)
  target_compile_definitions(crux-home PRIVATE HOME_SERVICE=1)
  set(samples "${KIT}/apps/home-desktop/tests/reader-samples")
  qt_add_resources(crux-home reader_checks PREFIX "/reader-check" BASE "${samples}" FILES
    "${samples}/Field.docx" "${samples}/Water.xlsx" "${samples}/Sky.pptx"
    "${samples}/Sprout.odt" "${samples}/Sprout.ods" "${samples}/Sprout.odp")
elseif(HOME_SERVICE)
  message(FATAL_ERROR "Generate the Home source kit with --home-service")
endif()
# Public OAuth application identifier only. Account grants stay in Home.
set(HOME_DROPBOX_APP_KEY "" CACHE STRING "Optional Dropbox public app key for the Home service")
if(NOT HOME_DROPBOX_APP_KEY STREQUAL "")
  string(LENGTH "${HOME_DROPBOX_APP_KEY}" dropboxKeyLength)
  if(NOT HOME_SERVICE OR dropboxKeyLength GREATER 256 OR NOT HOME_DROPBOX_APP_KEY MATCHES "^[a-zA-Z0-9_-]+$")
    message(FATAL_ERROR "Dropbox requires the Home service and a valid public app key")
  endif()
  target_compile_definitions(crux-home PRIVATE HOME_DROPBOX_APP_KEY="${HOME_DROPBOX_APP_KEY}")
endif()
# Personal OneDrive uses another device for sign-in, including in TV builds.
# No default registration. The only build input is a public application ID.
set(HOME_ONEDRIVE_CLIENT_ID "" CACHE STRING "Microsoft personal account public client ID")
if(NOT HOME_ONEDRIVE_CLIENT_ID STREQUAL "")
  string(LENGTH "${HOME_ONEDRIVE_CLIENT_ID}" oneDriveLength)
  string(REGEX REPLACE "[a-fA-F0-9]" "x" oneDriveShape "${HOME_ONEDRIVE_CLIENT_ID}")
  if(NOT HOME_SERVICE OR NOT oneDriveLength EQUAL 36 OR
     HOME_ONEDRIVE_CLIENT_ID MATCHES "[^a-fA-F0-9-]" OR NOT oneDriveShape STREQUAL "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx")
    message(FATAL_ERROR "OneDrive requires the Home service and a public application UUID")
  endif()
  target_compile_definitions(crux-home PRIVATE HOME_ONEDRIVE_CLIENT_ID="${HOME_ONEDRIVE_CLIENT_ID}")
endif()
# The optional desktop client file is read by the owner at sign-in only.
option(HOME_GOOGLE_DRIVE "Enable the desktop Google Drive sign-in trial" OFF)
if(HOME_GOOGLE_DRIVE)
  if(NOT HOME_SERVICE OR HOME_DEVICE)
    message(FATAL_ERROR "Google Drive requires the desktop Home service")
  endif()
  target_compile_definitions(crux-home PRIVATE HOME_GOOGLE_DRIVE=1)
endif()
if(HOME_GARDEN_VIEW)
  if((HOME_DEVICE AND NOT HOME_SERVICE) OR HOME_LOCAL_API)
    message(FATAL_ERROR "Garden View uses a separate desktop sample build")
  endif()
  target_compile_definitions(crux-home PRIVATE HOME_GARDEN_VIEW=1)
  set(view "${CMAKE_CURRENT_SOURCE_DIR}/garden-view")
  find_package(Git REQUIRED)
  if(HOME_SERVICE)
    set(filesPatch "${view}/live.patch" "${view}/conversations.patch")
  else()
    set(filesPatch "${view}/home.patch")
  endif()
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${filesPatch})
  execute_process(COMMAND "${GIT_EXECUTABLE}" apply --no-index --whitespace=error ${filesPatch}
    WORKING_DIRECTORY "${scene}" COMMAND_ERROR_IS_FATAL ANY)
  target_sources(crux-home PRIVATE garden-view/ProfileGate.h garden-view/FileSession.h garden-view/VisitDisplaySession.h garden-view/VisitLinkSession.h garden-view/VisitPlayback.h garden-view/VisitMicrophone.h garden-view/VisitCamera.h garden-view/PearlField.h garden-view/AtlasSculpture.h garden-view/GraphWarmup.h)
  set(HOME_FILES_API "" CACHE PATH "Development Files local runtime")
  if(HOME_FILES_API)
    find_program(FILES_NODE node REQUIRED)
    target_compile_definitions(crux-home PRIVATE HOME_FILES_API="${HOME_FILES_API}"
      FILES_NODE="${FILES_NODE}" FILES_HOST="${view}/file-owner.cjs")
  endif()
  qt_add_resources(crux-home garden_view PREFIX "/" BASE "${view}"
    FILES "${view}/ProfileGate.qml" "${view}/ProfilePad.qml" "${view}/ConversationDock.qml" "${view}/SharedFolder.qml" "${view}/RouteButton.qml" "${view}/RouteGlyph.qml"
          "${view}/WorkHome.qml" "${view}/MoodArt.qml" "${view}/ArtHome.qml" "${view}/MoodGallery.qml" "${view}/Classic.js" "${view}/ClassicDesktop.qml" "${view}/ClassicWindow.qml"
          "${view}/ClassicBevel.qml" "${view}/ClassicTile.qml" "${view}/ClassicButton.qml"
          "${view}/classic/monitor.png" "${view}/classic/weave.png"
          "${view}/classic/apps.png" "${view}/classic/atlas.png" "${view}/classic/builder.png"
          "${view}/classic/gyro.png" "${view}/classic/home.png" "${view}/classic/library.png"
          "${view}/classic/mood.png" "${view}/classic/settings.png" "${view}/classic/art.png"
          "${view}/classic/file.png" "${view}/classic/music.png" "${view}/classic/quiz.png" "${view}/classic/website.png"
          "${view}/MediaLibrary.qml" "${view}/JellyfinExport.qml" "${view}/LocalCode.qml" "${view}/ServiceLabel.qml" "${view}/ServiceMarks.js"
          "${view}/ForestAtmosphere.qml" "${view}/AtlasOrbit.qml" "${view}/Builder.qml" "${view}/BuilderPreview.qml" "${view}/BuilderFormat.js" "${view}/BuilderCanvas.qml"
          "${view}/GyroChat.qml" "${view}/HomeText.qml" "${view}/NoteLinks.qml" "${view}/HomeMedia.qml" "${view}/HomeDocument.qml" "${view}/LibraryFilters.qml" "${view}/GraphMode.qml" "${view}/GraphCamera.qml" "${view}/PanelScroll.qml" "${view}/AtlasWorkspace.qml" "${view}/HomeMap.qml" "${view}/AtlasBrowse.qml" "${view}/AtlasPreview.qml" "${view}/AtlasSaved.qml" "${view}/MoodPanel.qml" "${view}/LocationUrl.qml" "${view}/RouteBar.qml" "${view}/GardenTrail.qml" "${view}/GardenWindow.qml" "${view}/GardenView.qml" "${view}/Library.js" "${view}/GyroRequests.js" "${view}/GardenFiles.qml" "${view}/Map.js" "${view}/sample.json")
  qt_add_shaders(crux-home garden_light PREFIX "/" BASE "${view}"
    FILES "${view}/bloom.frag" "${view}/thread.frag" "${view}/atmosphere.frag" "${view}/orbit-forest.frag")
endif()
if(HOME_DEVICE)
  find_package(Git REQUIRED)
  set(wifiPatch "${CMAKE_CURRENT_SOURCE_DIR}/navigation/wifi.patch")
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${wifiPatch}")
  execute_process(COMMAND "${GIT_EXECUTABLE}" apply --no-index --whitespace=error "${wifiPatch}"
    WORKING_DIRECTORY "${scene}" COMMAND_ERROR_IS_FATAL ANY)
endif()
file(GLOB assets "${scene}/*.qml" "${scene}/*.js" "${scene}/*.json" "${scene}/*.png" "${scene}/*.wav")
qt_add_resources(crux-home scene PREFIX "/" BASE "${scene}" FILES ${assets})
qt_add_shaders(crux-home glass PREFIX "/" BASE "${scene}"
  FILES "${scene}/garden.frag" "${scene}/gyro.frag" "${scene}/silver.frag")
set(fonts "${KIT}/plasma-src/plasma-native/qml/fonts")
qt_add_resources(crux-home faces PREFIX "/fonts" BASE "${fonts}"
  FILES "${fonts}/Outfit-Regular.ttf" "${fonts}/CormorantGaramond-Latin.ttf")
# Developer builds can pin a throwaway Garden. Release builds never accept
# a runtime path override or fall back to an existing personal installation.
option(HOME_VISIT_PAIR_CHECK "Build only the isolated personal two-Home call check" OFF)
if(HOME_VISIT_PAIR_CHECK)
  if(HOME_DEVICE OR NOT HOME_SERVICE OR HOME_LOCAL_API OR HOME_GARDEN_TRIAL OR
     HOME_PROJECT_CHECK OR HOME_MIGRATE_CHECK OR HOME_SETUP_CHECK OR
     NOT (APPLE OR CMAKE_SYSTEM_NAME STREQUAL "Linux"))
    message(FATAL_ERROR "The two-Home check needs a dedicated personal Home service build on macOS or Linux")
  endif()
  target_compile_definitions(crux-home PRIVATE HOME_VISIT_PAIR_CHECK=1)
  install(CODE "message(FATAL_ERROR \"Never install the two-Home test fixture\")")
endif()
option(HOME_PROJECT_CHECK "Build only the isolated TV project chat test" OFF)
if(HOME_PROJECT_CHECK)
  if(NOT HOME_DEVICE OR NOT HOME_SERVICE OR
     NOT HOME_ONEDRIVE_CLIENT_ID STREQUAL "" OR NOT HOME_DROPBOX_APP_KEY STREQUAL "" OR
     NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/project-provider.cjs")
    message(FATAL_ERROR "Project chat checks require local TV test sources and an unregistered service")
  endif()
  target_compile_definitions(crux-home PRIVATE
    HOME_PROJECT_CHECK="${CMAKE_CURRENT_SOURCE_DIR}/tests/project-provider.cjs")
endif()
option(HOME_MIGRATE_CHECK "Build only the isolated TV sign-in test" OFF)
if(HOME_MIGRATE_CHECK)
  if(NOT HOME_DEVICE OR NOT HOME_SERVICE OR HOME_PROJECT_CHECK OR
     NOT HOME_ONEDRIVE_CLIENT_ID STREQUAL "" OR NOT HOME_DROPBOX_APP_KEY STREQUAL "" OR
     NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/migrate-provider.cjs" OR
     NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/../../tools/home-runtime/dropbox-fixture.cjs" OR
     NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/../../tools/home-runtime/onedrive-fixture.cjs")
    message(FATAL_ERROR "Migrate checks require local TV test sources and an unregistered service")
  endif()
  target_compile_definitions(crux-home PRIVATE
    HOME_DROPBOX_APP_KEY="synthetic-public-key"
    HOME_ONEDRIVE_CLIENT_ID="00000000-0000-0000-0000-000000000001"
    HOME_MIGRATE_CHECK="${CMAKE_CURRENT_SOURCE_DIR}/tests/migrate-provider.cjs")
endif()
option(HOME_SETUP_CHECK "Build only the isolated local setup recovery test" OFF)
if(HOME_SETUP_CHECK)
  if(NOT HOME_DEVICE OR NOT HOME_SERVICE OR HOME_PROJECT_CHECK OR HOME_MIGRATE_CHECK OR
     NOT HOME_ONEDRIVE_CLIENT_ID STREQUAL "" OR NOT HOME_DROPBOX_APP_KEY STREQUAL "" OR
     NOT EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/setup-owner.cjs")
    message(FATAL_ERROR "Setup recovery requires local TV test sources and an unregistered service")
  endif()
  target_compile_definitions(crux-home PRIVATE
    HOME_SETUP_CHECK="${CMAKE_CURRENT_SOURCE_DIR}/tests/setup-owner.cjs")
endif()
set(HOME_GARDEN_TRIAL "" CACHE PATH "Isolated directory from tests/seed-garden.cjs")
if(HOME_GARDEN_TRIAL)
  if(NOT HOME_SERVICE OR HOME_DEVICE OR NOT HOME_GARDEN_TRIAL MATCHES "/Garden-Trial-[a-zA-Z0-9]+$"
     OR NOT EXISTS "${HOME_GARDEN_TRIAL}/Home-v1/files.version")
    message(FATAL_ERROR "Use a freshly seeded desktop trial directory")
  endif()
  find_package(Qt6 6.8 REQUIRED COMPONENTS Test)
  target_link_libraries(crux-home PRIVATE Qt6::Test)
  target_compile_definitions(crux-home PRIVATE HOME_GARDEN_TRIAL="${HOME_GARDEN_TRIAL}")
endif()
if(HOME_SERVICE AND CMAKE_SYSTEM_NAME STREQUAL "Linux")
  target_sources(crux-home PRIVATE speech/SpeechSession.h speech/LinuxSpeech.cpp)
  if(NOT HOME_DEVICE AND NOT HOME_GARDEN_TRIAL)
    find_package(Qt6 6.8 REQUIRED COMPONENTS DBus)
    target_compile_definitions(crux-home PRIVATE HOME_QUIT_ALERTS)
    target_sources(crux-home PRIVATE garden-view/QuitAlerts.h garden-view/LinuxAlerts.cpp)
    target_link_libraries(crux-home PRIVATE Qt6::DBus)
    add_executable(crux-calendar-alert garden-view/LinuxNotify.cpp)
    target_link_libraries(crux-calendar-alert PRIVATE Qt6::DBus)
    add_dependencies(crux-home crux-calendar-alert)
    add_executable(home-linux-alerts-check EXCLUDE_FROM_ALL
      tests/LinuxAlertsCheck.cpp garden-view/QuitAlerts.h garden-view/LinuxAlerts.cpp)
    target_link_libraries(home-linux-alerts-check PRIVATE Qt6::DBus)
    install(TARGETS crux-calendar-alert RUNTIME DESTINATION lib/crux-home)
  endif()
endif()
set(runtime bin)
if(APPLE)
  enable_language(OBJCXX)
  if(HOME_SERVICE)
    if(NOT HOME_DEVICE AND NOT HOME_GARDEN_TRIAL)
      target_compile_definitions(crux-home PRIVATE HOME_MAC_VISIT)
      target_sources(crux-home PRIVATE garden-view/MacVisitPanel.h garden-view/MacVisitPanel.mm)
      set_source_files_properties(garden-view/MacVisitPanel.mm PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
      target_link_libraries(crux-home PRIVATE "-framework WebKit")
      add_executable(home-visit-pane-check MACOSX_BUNDLE EXCLUDE_FROM_ALL
        tests/MacVisitPanelCheck.mm garden-view/MacVisitPanel.h garden-view/MacVisitPanel.mm)
      set_target_properties(home-visit-pane-check PROPERTIES OBJCXX_STANDARD 17
        MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_BINARY_DIR}/HomeInfo.plist.in")
      target_compile_options(home-visit-pane-check PRIVATE "$<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>")
      target_link_libraries(home-visit-pane-check PRIVATE Qt6::Quick Qt6::Network
        "-framework AppKit" "-framework AVFoundation" "-framework WebKit")
      target_compile_definitions(crux-home PRIVATE HOME_QUIT_ALERTS)
      target_sources(crux-home PRIVATE garden-view/QuitAlerts.h garden-view/MacAlerts.mm)
      set_source_files_properties(garden-view/MacAlerts.mm PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
      target_link_libraries(crux-home PRIVATE "-framework UserNotifications")
      add_executable(home-quit-alerts-check EXCLUDE_FROM_ALL
        tests/MacAlertsCheck.mm garden-view/QuitAlerts.h garden-view/MacAlerts.mm)
      target_compile_definitions(home-quit-alerts-check PRIVATE HOME_TEST_ALERT_CENTER)
      set_target_properties(home-quit-alerts-check PROPERTIES OBJCXX_STANDARD 17)
      target_compile_options(home-quit-alerts-check PRIVATE "$<$<COMPILE_LANGUAGE:OBJCXX>:-fobjc-arc>")
      target_link_libraries(home-quit-alerts-check PRIVATE Qt6::Core "-framework Foundation" "-framework UserNotifications")
    endif()
    target_sources(crux-home PRIVATE speech/SpeechSession.h speech/MacSpeech.mm)
    set_source_files_properties(speech/MacSpeech.mm PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
    set_property(TARGET crux-home PROPERTY OBJCXX_STANDARD 17)
    target_link_libraries(crux-home PRIVATE "-framework Speech" "-framework AVFoundation" "-framework AVFAudio")
    # Include the prompts even in unbundled development builds before deployment.
    # Preserve Qt’s deployment target, localization and graphics metadata.
    file(READ "${Qt6_DIR}/macos/Info.plist.app.in" homeInfo)
    string(REPLACE "</dict>" "<key>NSMicrophoneUsageDescription</key>
    <string>Use the microphone when you choose Speak in Gyro or allow audio during a visit.</string>
    <key>NSCameraUsageDescription</key>
    <string>Use the camera when you allow video during a visit.</string>
    <key>NSSpeechRecognitionUsageDescription</key>
    <string>Recognize a timer, light or thermostat request on this Mac for your review.</string>
    </dict>" homeInfo "${homeInfo}")
    file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/HomeInfo.plist.in" "${homeInfo}")
    set_property(TARGET crux-home PROPERTY MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_BINARY_DIR}/HomeInfo.plist.in")
  endif()
  target_sources(crux-home PRIVATE ../gyro/native/motion.mm)
  target_link_libraries(crux-home PRIVATE "-framework AppKit" "-framework CoreFoundation" "-framework CoreGraphics" "-framework ImageIO")
  set_target_properties(crux-home PROPERTIES OUTPUT_NAME "Crux Garden Home"
    MACOSX_BUNDLE_GUI_IDENTIFIER garden.crux.Home
    MACOSX_BUNDLE_BUNDLE_NAME "Crux Garden Home"
    MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
    MACOSX_BUNDLE_BUNDLE_VERSION "${PROJECT_VERSION}")
  if(HOME_GARDEN_TRIAL)
    set_target_properties(crux-home PROPERTIES MACOSX_BUNDLE_GUI_IDENTIFIER garden.crux.Atlas
      MACOSX_BUNDLE_BUNDLE_NAME "Crux Garden Atlas")
  endif()
  set(data "Crux Garden Home.app/Contents/Resources")
elseif(HOME_DEVICE)
  # The update health service and boot probes identify this process by name.
  set(data "libexec/crux-home")
  set(runtime "${data}")
  if(HOME_SERVICE AND CMAKE_SYSTEM_NAME STREQUAL "Linux")
    add_subdirectory(navigation/tv-focus)
    set_target_properties(crux-tv-focus PROPERTIES AUTOMOC OFF AUTOUIC OFF AUTORCC OFF)
    add_dependencies(crux-home crux-tv-focus)
    install(TARGETS crux-tv-focus RUNTIME DESTINATION "${runtime}")
    install(FILES navigation/tv-focus/LICENSE.wlr-protocols DESTINATION "${data}/licenses")
  endif()
  set_target_properties(crux-home PROPERTIES OUTPUT_NAME gyro)
  set_target_properties(plasmanative PROPERTIES BUILD_WITH_INSTALL_RPATH YES INSTALL_RPATH "")
elseif(WIN32)
  enable_language(RC)
  configure_file(version.rc.in version.rc @ONLY)
  target_sources(crux-home PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/version.rc")
  target_link_libraries(crux-home PRIVATE shell32 ole32)
  if(HOME_SERVICE AND NOT HOME_GARDEN_TRIAL)
    target_compile_definitions(crux-home PRIVATE HOME_QUIT_ALERTS)
    target_sources(crux-home PRIVATE garden-view/QuitAlerts.h garden-view/WindowsAlerts.cpp garden-view/WindowsTray.cpp)
  endif()
  set(data ".")
else()
  set(data "lib/crux-home")
  set_target_properties(plasmanative PROPERTIES BUILD_WITH_INSTALL_RPATH YES INSTALL_RPATH "")
  install(FILES crux-home.desktop DESTINATION share/applications)
  install(FILES "${scene}/mark.png" DESTINATION share/pixmaps RENAME crux-home.png)
endif()
if(HOME_SERVICE)
  # Include native pickers and multimedia in deployment tools' imports scan.
  configure_file("${view}/HomeMedia.qml" "${scene}/MediaImports.qml" COPYONLY)
  configure_file("${view}/GardenFiles.qml" "${scene}/FilesImports.qml" COPYONLY)
  set(files "${data}/files")
  if(APPLE OR WIN32)
    find_program(HOME_NODE node REQUIRED)
    execute_process(COMMAND "${HOME_NODE}" -p "process.platform+'-'+process.arch"
      OUTPUT_VARIABLE addon OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)
    get_filename_component(node_bin "${HOME_NODE}" DIRECTORY)
    find_file(node_license NAMES LICENSE LICENSE.txt PATHS "${node_bin}" "${node_bin}/.." NO_DEFAULT_PATH REQUIRED)
    install(PROGRAMS "${HOME_NODE}" DESTINATION "${files}")
    install(FILES "${node_license}" DESTINATION "${data}/licenses" RENAME Node-LICENSE.txt)
  elseif(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64)$")
    set(addon linux-arm64)
  elseif(CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|amd64)$")
    set(addon linux-x64)
  else()
    message(FATAL_ERROR "Unsupported Home API target")
  endif()
  set(prebuilds "node_modules/better-sqlite3/prebuilds")
  install(DIRECTORY "${KIT}/runtime/" DESTINATION "${files}" PATTERN "prebuilds" EXCLUDE)
  install(FILES "${KIT}/runtime/${prebuilds}/${addon}.node" DESTINATION "${files}/${prebuilds}")
endif()
install(TARGETS crux-home BUNDLE DESTINATION . RUNTIME DESTINATION "${runtime}")
install(DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/plasma/qml/Crux"
  DESTINATION "${data}/plasma" PATTERN "*.qrc" EXCLUDE)
install(DIRECTORY licenses/ DESTINATION "${data}/licenses")
install(FILES "${KIT}/LICENSE" "${fonts}/Outfit-OFL.txt" "${fonts}/CormorantGaramond-OFL.txt"
  DESTINATION "${data}/licenses")
install(FILES "${KIT}/plasma-src/LICENSE" DESTINATION "${data}/licenses" RENAME Plasma-UI-LICENSE)
install(FILES "${KIT}/plasma-src/plasma-native/LICENSE" DESTINATION "${data}/licenses" RENAME Plasma-Native-LICENSE)
if(UNIX AND NOT APPLE AND NOT HOME_DEVICE)
  set(CPACK_GENERATOR RPM)
  set(CPACK_PACKAGE_NAME crux-garden-home-preview)
  set(CPACK_PACKAGE_FILE_NAME "${CPACK_PACKAGE_NAME}-${PROJECT_VERSION}-${CMAKE_SYSTEM_PROCESSOR}")
  set(CPACK_PACKAGE_VENDOR "Crux Garden")
  set(CPACK_RPM_PACKAGE_LICENSE "MIT AND OFL-1.1")
  set(CPACK_PACKAGE_DESCRIPTION_SUMMARY "Crux Garden Home interactive Qt preview")
  set(CPACK_RPM_PACKAGE_REQUIRES "nodejs22, qt6-qtdeclarative >= 6.8, qt6-qtwayland, qt6-qtsvg, qt6-qtmultimedia, qt6-qtimageformats, poppler-utils")
  set(CPACK_PACKAGING_INSTALL_PREFIX /usr)
  set(CPACK_RPM_PACKAGE_RELOCATABLE OFF)
  include(CPack)
endif()

if(HOME_TV_ECHO)
  if(NOT HOME_SERVICE)
    message(FATAL_ERROR "TV echo cancellation requires the Home service")
  endif()
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(SPEEXDSP REQUIRED IMPORTED_TARGET speexdsp)
  add_library(home-tv-echo INTERFACE)
  target_compile_definitions(home-tv-echo INTERFACE HOME_TV_ECHO=1)
  target_link_libraries(home-tv-echo INTERFACE Qt6::Core PkgConfig::SPEEXDSP)
  target_link_libraries(crux-home PRIVATE home-tv-echo)
  add_executable(home-visit-echo-check EXCLUDE_FROM_ALL tests/VisitEchoCheck.cpp)
  target_link_libraries(home-visit-echo-check PRIVATE home-tv-echo)
endif()

# Isolated client discovery and loopback protocol tests. No real player launches.
if(HOME_SERVICE AND NOT HOME_DEVICE)
  add_executable(home-conversation-media-check EXCLUDE_FROM_ALL tests/ConversationMediaCheck.cpp)
  target_link_libraries(home-conversation-media-check PRIVATE Qt6::Core)
  add_executable(home-backup-volumes-check EXCLUDE_FROM_ALL tests/BackupVolumesCheck.cpp)
  target_link_libraries(home-backup-volumes-check PRIVATE Qt6::Core)
  add_executable(home-retro-check EXCLUDE_FROM_ALL tests/RetroLibraryCheck.cpp)
  target_link_libraries(home-retro-check PRIVATE Qt6::Core)
  add_executable(home-tv-focus-check EXCLUDE_FROM_ALL tests/TvFocusCheck.cpp)
  target_link_libraries(home-tv-focus-check PRIVATE Qt6::Core)
  add_executable(home-visit-display-check EXCLUDE_FROM_ALL tests/VisitDisplayCheck.cpp garden-view/VisitDisplaySession.h garden-view/VisitLinkSession.h garden-view/VisitPlayback.h garden-view/VisitMicrophone.h garden-view/VisitCamera.h)
  target_link_libraries(home-visit-display-check PRIVATE Qt6::Quick Qt6::Multimedia Qt6::Network)
  add_executable(home-visit-camera-check EXCLUDE_FROM_ALL tests/VisitCameraCheck.cpp garden-view/VisitCamera.h)
  target_link_libraries(home-visit-camera-check PRIVATE Qt6::Gui Qt6::Multimedia)
  add_executable(home-visit-microphone-check EXCLUDE_FROM_ALL tests/VisitMicrophoneCheck.cpp garden-view/VisitMicrophone.h)
  target_link_libraries(home-visit-microphone-check PRIVATE Qt6::Core Qt6::Multimedia)
  add_executable(home-visit-playback-check EXCLUDE_FROM_ALL tests/VisitPlaybackCheck.cpp garden-view/VisitLinkSession.h garden-view/VisitPlayback.h garden-view/VisitMicrophone.h garden-view/VisitCamera.h)
  target_link_libraries(home-visit-playback-check PRIVATE Qt6::Quick Qt6::Multimedia Qt6::Network)
  if(HOME_TV_ECHO)
    target_link_libraries(home-visit-playback-check PRIVATE home-tv-echo)
    target_link_libraries(home-visit-display-check PRIVATE home-tv-echo)
  endif()
  qt_add_resources(home-visit-playback-check playback_test PREFIX "/test" BASE "tests" FILES tests/PlaybackScene.qml)
  qt_add_resources(home-visit-playback-check playback_scene PREFIX "/test" BASE "${scene}" FILES
    "${scene}/VisitDisplay.qml" "${scene}/ControlFrost.qml" "${scene}/Palettes.js"
    "${scene}/RouteTransition.qml" "${scene}/RouteMotion.qml")
  add_executable(home-tv-clients-check EXCLUDE_FROM_ALL tests/TvClientsCheck.cpp)
  target_link_libraries(home-tv-clients-check PRIVATE Qt6::Core)
  add_executable(home-steam-check EXCLUDE_FROM_ALL tests/SteamLibraryCheck.cpp)
  target_link_libraries(home-steam-check PRIVATE Qt6::Core)
  add_executable(home-client-check EXCLUDE_FROM_ALL tests/GameClientsCheck.cpp)
  target_link_libraries(home-client-check PRIVATE Qt6::Core)
  add_executable(home-library-check EXCLUDE_FROM_ALL tests/LibraryServicesCheck.cpp)
  target_link_libraries(home-library-check PRIVATE Qt6::Network)
  add_executable(home-controller-check EXCLUDE_FROM_ALL tests/ControllerCheck.cpp)
  target_link_libraries(home-controller-check PRIVATE Qt6::Gui)
  add_executable(home-kiwix-check EXCLUDE_FROM_ALL tests/KiwixSearchCheck.cpp garden-view/KiwixSearch.h)
  target_link_libraries(home-kiwix-check PRIVATE Qt6::Network Qt6::Gui)
  if(UNIX)
    add_executable(home-kiwix-tv-check EXCLUDE_FROM_ALL tests/KiwixSearchCheck.cpp garden-view/KiwixSearch.h)
    target_compile_definitions(home-kiwix-tv-check PRIVATE HOME_DEVICE=1)
    target_link_libraries(home-kiwix-tv-check PRIVATE Qt6::Network Qt6::Gui)
    add_custom_target(check-tv-wikipedia COMMAND home-kiwix-tv-check DEPENDS home-kiwix-tv-check)
  endif()
  add_executable(home-speech-check EXCLUDE_FROM_ALL tests/SpeechCheck.cpp speech/SpeechSession.h)
  target_link_libraries(home-speech-check PRIVATE Qt6::Gui)
  add_executable(home-alerts-check EXCLUDE_FROM_ALL tests/CalendarAlertsCheck.cpp)
  target_link_libraries(home-alerts-check PRIVATE Qt6::Quick Qt6::Multimedia)
  add_executable(home-quit-plan-check EXCLUDE_FROM_ALL tests/QuitPlanCheck.cpp)
  target_link_libraries(home-quit-plan-check PRIVATE Qt6::Core)
  add_executable(home-tray-check EXCLUDE_FROM_ALL tests/WindowsTrayCheck.cpp)
  set_target_properties(home-tray-check PROPERTIES AUTOMOC OFF AUTOUIC OFF AUTORCC OFF)
  if(WIN32)
    target_sources(home-tray-check PRIVATE garden-view/WindowsTray.cpp)
    target_link_libraries(home-tray-check PRIVATE shell32 user32)
  endif()
  add_executable(home-tray-policy-check EXCLUDE_FROM_ALL
    tests/TrayPolicyCheck.cpp garden-view/QuitAlerts.h garden-view/WindowsAlerts.cpp)
  target_link_libraries(home-tray-policy-check PRIVATE Qt6::Core)
  # Exercise the packaged motion and palette without launching Home or
  # accessing a profile. Keep the test directory outside the application QRC.
  if(TARGET Qt6::qmltestrunner)
    set(routes "${CMAKE_CURRENT_BINARY_DIR}/route-tests")
    add_custom_target(check-routes
      COMMAND "${CMAKE_COMMAND}" -E make_directory "${routes}"
      COMMAND "${CMAKE_COMMAND}" -E touch "${routes}/clip.wav"
      COMMAND "${CMAKE_COMMAND}" -E copy_if_different
        "${scene}/ControlFrost.qml" "${scene}/Palettes.js"
        "${scene}/RouteMotion.qml" "${scene}/RouteLoader.qml"
        "${view}/Map.js" "${view}/GraphMode.qml" "${view}/RouteButton.qml" "${view}/RouteGlyph.qml"
        "${view}/ProfilePad.qml" "${view}/ConversationDock.qml" "${view}/HomeMedia.qml"
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/tst_conversationmedia.qml"
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/tst_atlaslocations.qml"
        "${CMAKE_CURRENT_SOURCE_DIR}/tests/tst_routes.qml" "${routes}"
      COMMAND "${CMAKE_COMMAND}" -E env QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software
        QT_QUICK_CONTROLS_STYLE=Basic "$<TARGET_FILE:Qt6::qmltestrunner>" -input "${routes}"
      VERBATIM)
  endif()
  add_custom_target(check-companions
    COMMAND home-conversation-media-check
    COMMAND home-tray-check
    COMMAND home-tray-policy-check
    COMMAND home-quit-plan-check
    COMMAND home-speech-check
    COMMAND home-backup-volumes-check
    COMMAND home-retro-check
    COMMAND home-tv-focus-check
    COMMAND home-tv-clients-check
    COMMAND home-visit-display-check
    COMMAND home-visit-camera-check
    COMMAND home-visit-microphone-check
    COMMAND home-visit-playback-check
    COMMAND home-steam-check
    COMMAND home-client-check
    COMMAND home-library-check
    COMMAND home-kiwix-check
    COMMAND home-controller-check
    DEPENDS home-visit-camera-check home-visit-microphone-check home-visit-display-check home-visit-playback-check home-backup-volumes-check home-tray-check home-tray-policy-check home-quit-plan-check home-tv-focus-check home-tv-clients-check home-speech-check home-retro-check home-steam-check home-controller-check home-client-check home-library-check home-kiwix-check)
  add_dependencies(check-companions home-conversation-media-check)
  if(UNIX)
    add_dependencies(check-companions check-tv-wikipedia)
  endif()
endif()
