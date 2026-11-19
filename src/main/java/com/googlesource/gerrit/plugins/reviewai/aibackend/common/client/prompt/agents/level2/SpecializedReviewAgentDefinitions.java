/*
 * Copyright (c) 2026. Amarula Solutions
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.prompt.agents.level2;

import static com.googlesource.gerrit.plugins.reviewai.utils.GsonUtils.getGson;

import com.google.common.base.CaseFormat;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.prompt.skills.ReviewAgentSkills;
import com.googlesource.gerrit.plugins.reviewai.utils.FileUtils;
import java.io.InputStreamReader;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import lombok.extern.slf4j.Slf4j;

@Slf4j
public final class SpecializedReviewAgentDefinitions {
  private static final String SKILL_CATALOG = "skills/specialized-reviewers.json";
  private static volatile List<SpecializedReviewAgentDefinition> cachedDefinitions;

  private SpecializedReviewAgentDefinitions() {}

  public static List<SpecializedReviewAgentDefinition> load() {
    List<SpecializedReviewAgentDefinition> definitions = cachedDefinitions;
    if (definitions != null) {
      return definitions;
    }
    synchronized (SpecializedReviewAgentDefinitions.class) {
      if (cachedDefinitions == null) {
        cachedDefinitions = loadDefinitions();
      }
      return cachedDefinitions;
    }
  }

  private static List<SpecializedReviewAgentDefinition> loadDefinitions() {
    Map<String, SpecializedReviewAgentDefinition> definitions = new LinkedHashMap<>();
    try (InputStreamReader reader = FileUtils.getInputStreamReader(SKILL_CATALOG)) {
      String[] skills = getGson().fromJson(reader, String[].class);
      for (String name : skills) {
        var skill = ReviewAgentSkills.load(name);
        var definition =
            new SpecializedReviewAgentDefinition(
                SpecializedReviewAgentDefinition.normalizeName(skill.name()),
                skill.description(),
                "You are Review"
                    + CaseFormat.LOWER_HYPHEN.to(CaseFormat.UPPER_CAMEL, skill.name())
                    + "Agent. "
                    + skill.content());
        definitions.put(definition.normalizedName(), definition);
      }
    } catch (Exception e) {
      log.warn("Unable to load specialized review agent definitions", e);
    }
    return definitions.values().stream()
        .sorted(Comparator.comparing(SpecializedReviewAgentDefinition::normalizedName))
        .toList();
  }

  public static Optional<SpecializedReviewAgentDefinition> findByName(String name) {
    String normalizedName = SpecializedReviewAgentDefinition.normalizeName(name);
    return load().stream()
        .filter(definition -> definition.normalizedName().equals(normalizedName))
        .findFirst();
  }

  public static Optional<String> findSkillName(String name) {
    return findByName(name).map(SpecializedReviewAgentDefinition::skillName);
  }

  public static String triageAgentList() {
    return load().stream()
        .map(
            definition ->
                definition.normalizedName() + ": " + definition.getShortDescription().strip())
        .reduce((left, right) -> left + "\n" + right)
        .orElse("");
  }

  public static String agentNames() {
    return load().stream()
        .map(SpecializedReviewAgentDefinition::normalizedName)
        .reduce((left, right) -> left + ", " + right)
        .orElse("");
  }
}
