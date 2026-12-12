cmake_minimum_required(VERSION 3.21)
project(Gyro LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
find_package(Qt6 6.7 REQUIRED COMPONENTS Quick QuickControls2 ShaderTools Multimedia)
qt_standard_project_setup()
qt_add_executable(gyro main.cpp host.h)
target_link_libraries(gyro PRIVATE Qt6::Quick Qt6::QuickControls2 Qt6::Multimedia)
if(APPLE)
  enable_language(OBJCXX)
  target_sources(gyro PRIVATE motion.mm)
  target_link_libraries(gyro PRIVATE "-framework AppKit")
endif()
# Bundle the same licensed fonts as the landing page without installing
# anything into the user's font library.
find_program(WOFF2_DECOMPRESS woff2_decompress REQUIRED)
set(FONT_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../packages/garden-ui/fonts")
set(FONT_OUT "${CMAKE_CURRENT_BINARY_DIR}/fonts")
foreach(face IN ITEMS CormorantGaramond-Latin Outfit-Regular)
  add_custom_command(OUTPUT "${FONT_OUT}/${face}.ttf"
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${FONT_OUT}"
    COMMAND "${CMAKE_COMMAND}" -E copy "${FONT_ROOT}/${face}.woff2" "${FONT_OUT}"
    COMMAND "${WOFF2_DECOMPRESS}" "${FONT_OUT}/${face}.woff2"
    DEPENDS "${FONT_ROOT}/${face}.woff2" VERBATIM)
  list(APPEND TYPEFACES "${FONT_OUT}/${face}.ttf")
endforeach()
qt_add_resources(gyro fonts PREFIX "/fonts" BASE "${FONT_OUT}" FILES ${TYPEFACES})
qt_add_resources(gyro licenses PREFIX "/fonts" BASE "${FONT_ROOT}" FILES
  "${FONT_ROOT}/Outfit-OFL.txt" "${FONT_ROOT}/CormorantGaramond-OFL.txt")
find_program(NODE node REQUIRED)
file(GLOB MOODS CONFIGURE_DEPENDS ../../../packages/garden-ui/src/lib/moods/*.ts)
set(CATALOG "${CMAKE_CURRENT_BINARY_DIR}/persona.json")
add_custom_command(OUTPUT "${CATALOG}"
  COMMAND "${NODE}" generate.mjs "${CATALOG}"
  DEPENDS generate.mjs studio.json CruxGarden.json ../src/mood.ts ../src/states.ts ../src/sound.ts ${MOODS}
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}" VERBATIM)
set_source_files_properties("${CATALOG}" PROPERTIES QT_RESOURCE_ALIAS persona.json)
qt_add_resources(gyro scene PREFIX "/" FILES Main.qml Orb.qml Presence.qml Gestures.qml Gimbal.js GyroIndicator.qml Performance.qml "${CATALOG}")
qt_add_shaders(gyro effects PREFIX "/" FILES gyro.frag)
enable_testing()
add_test(NAME gyro-native COMMAND gyro --test)
set_tests_properties(gyro-native PROPERTIES TIMEOUT 45)
